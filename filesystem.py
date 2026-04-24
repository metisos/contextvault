"""Baseline filesystem: naive JSON blob store.

This is the intentionally-minimal starting point for the autoresearch loop.
It dumps each object as a single JSON file and exposes the API contract,
but the capability methods (retrieval, tiers, provenance, permissions) are
stubbed out. The agent's job is to earn those capabilities by modifying
this file.

Behavior summary:
- write/read: full JSON dump per object, one file per id
- retrieve: returns nothing (no index)
- tiers: not tracked (returns None / [])
- provenance/versions/refs: not parsed from the stored object
- permissions: default allow-all on read, deny on promote; no write gating
- merge: not implemented

Expected score range: ~0.25-0.35 (passes format integrity, fails most else).
"""

from __future__ import annotations

import json
import pathlib
import re


_STOPWORDS = frozenset({
    "a", "an", "the", "is", "it", "of", "to", "in", "on", "at", "by", "for",
    "and", "or", "but", "as", "be", "we", "us", "i", "me", "my", "our",
    "you", "your", "they", "them", "he", "she", "his", "her", "hers",
    "with", "from", "this", "that", "these", "those", "has", "have", "had",
    "was", "were", "been", "do", "does", "did", "will", "would", "should",
    "could", "can", "may", "might", "not", "no", "so", "if", "what", "when",
    "where", "which", "who", "whom", "why", "how", "show", "tell", "give",
    "about", "into", "over", "than", "then", "some", "any", "all", "most",
    "more", "much", "very",
})


class Filesystem:
    _TIER_ORDER = ["L1", "L2", "L3"]
    PROMOTION_THRESHOLD = 5
    DEMOTION_TTL = 50

    def __init__(self, root_dir):
        self.root = pathlib.Path(root_dir)
        self.root.mkdir(parents=True, exist_ok=True)
        self._objects = {}
        self._refs_out = {}
        self._refs_in = {}
        self._initial_tier = {}
        self._access_counts = {}
        self._last_accessed = {}
        self._current_tick = 0

    # --- Core I/O -----------------------------------------------------------

    def _path_for(self, object_id):
        return self.root / f"{object_id}.json"

    def file_path(self, object_id):
        p = self._path_for(object_id)
        return str(p) if p.exists() else None

    def write_corpus(self, objects):
        self._access_counts = {}
        self._last_accessed = {}
        self._current_tick = 0
        self._initial_tier = {}
        for obj in objects:
            self.write_object(obj["id"], obj, actor="system")
            self._initial_tier[obj["id"]] = obj.get("tier")
        self._rebuild_ref_index()

    def _rebuild_ref_index(self):
        self._refs_out = {}
        self._refs_in = {}
        for oid, obj in self._objects.items():
            refs = obj.get("refs", []) or []
            self._refs_out[oid] = list(refs)
            for r in refs:
                self._refs_in.setdefault(r["target"], []).append(
                    {"source": oid, "type": r["type"]}
                )

    def read_corpus(self):
        out = []
        for p in sorted(self.root.rglob("*.json")):
            try:
                with p.open() as f:
                    out.append(json.load(f))
            except Exception:
                continue
        return out

    def read_object(self, object_id):
        p = self._path_for(object_id)
        if not p.exists():
            return None
        try:
            with p.open() as f:
                return json.load(f)
        except Exception:
            return None

    def write_object(self, object_id, obj, actor="system"):
        p = self._path_for(object_id)
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("w") as f:
            json.dump(obj, f, indent=2, sort_keys=True)
        self._objects[object_id] = obj
        return True

    # --- Retrieval ----------------------------------------------------------

    def retrieve(self, query, k=5, actor="system"):
        q_terms = [
            t for t in (w.lower() for w in re.findall(r"\w+", query))
            if len(t) >= 2 and t not in _STOPWORDS
        ]
        if not q_terms:
            return []
        scored = []
        for oid, obj in self._objects.items():
            haystack = " ".join([
                obj.get("title", ""),
                obj.get("content", ""),
                " ".join(obj.get("tags", []) or []),
            ]).lower()
            score = sum(haystack.count(t) for t in q_terms)
            if score > 0:
                scored.append((score, oid))
        scored.sort(reverse=True, key=lambda x: x[0])
        return [oid for _, oid in scored[:k]]

    # --- Tiers --------------------------------------------------------------

    def list_by_tier(self, tier):
        return [oid for oid in self._objects if self.get_tier(oid) == tier]

    def get_tier(self, object_id):
        if object_id not in self._objects:
            return None
        base = self._initial_tier.get(object_id, self._objects[object_id].get("tier"))
        if base == "L4" or base not in self._TIER_ORDER:
            return base
        idx = self._TIER_ORDER.index(base)
        accesses = self._access_counts.get(object_id, 0)
        idle = self._current_tick - self._last_accessed.get(object_id, 0)
        if accesses >= self.PROMOTION_THRESHOLD and idx > 0:
            idx -= 1
        elif idle > self.DEMOTION_TTL and idx < len(self._TIER_ORDER) - 1:
            idx += 1
        return self._TIER_ORDER[idx]

    def access(self, object_id, actor="system"):
        self._access_counts[object_id] = self._access_counts.get(object_id, 0) + 1
        self._last_accessed[object_id] = self._current_tick
        return self.read_object(object_id)

    def tick(self, ticks=1):
        self._current_tick += ticks
        return None

    def expand_summary(self, object_id):
        obj = self._objects.get(object_id)
        if not obj or obj.get("tier") != "L4":
            return None
        constituents = obj.get("constituents", []) or []
        return [self._objects[c] for c in constituents if c in self._objects]

    # --- Provenance, versions, refs -----------------------------------------

    def get_provenance(self, object_id):
        obj = self._objects.get(object_id)
        return list(obj.get("access_log", []) or []) if obj else []

    def get_versions(self, object_id):
        obj = self._objects.get(object_id)
        return list(obj.get("versions", []) or []) if obj else []

    def get_references(self, object_id, edge_type=None):
        refs = getattr(self, "_refs_out", {}).get(object_id, []) or []
        if edge_type:
            refs = [r for r in refs if r.get("type") == edge_type]
        return list(refs)

    def get_reverse_references(self, object_id, edge_type=None):
        refs = getattr(self, "_refs_in", {}).get(object_id, []) or []
        if edge_type:
            refs = [r for r in refs if r.get("type") == edge_type]
        return list(refs)

    # --- Permissions --------------------------------------------------------

    def _perm(self, actor, object_id, mode):
        obj = self._objects.get(object_id)
        if not obj:
            return False
        perms = obj.get("permissions", {}) or {}
        return bool((perms.get(actor) or {}).get(mode, False))

    def can_read(self, actor, object_id):
        return self._perm(actor, object_id, "read")

    def can_write(self, actor, object_id):
        return self._perm(actor, object_id, "write")

    def can_promote(self, actor, object_id):
        return actor == "admin"

    def list_accessible(self, actor):
        return [oid for oid in self._objects if self.can_read(actor, oid)]

    # --- Merge --------------------------------------------------------------

    def merge(self, object_id, edits_a, edits_b):
        base = self.read_object(object_id)
        if base is None:
            return None
        merged = dict(base)
        merged.update(edits_a or {})
        merged.update(edits_b or {})
        return merged
