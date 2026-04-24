"""Filesystem implementation — YAML front-matter + markdown body.

Format per object (one .md file):

    ---
    <YAML metadata: id, title, tier, tags, refs, versions, permissions, ...>
    ---
    # Title

    Markdown body (the `content` field, stored verbatim).

PyYAML quotes ambiguous scalars ("1.0", "NO"), so the Norway problem is
handled. Body is normalized to a single trailing newline on both write
and read, so append-trailing-whitespace hand-edits round-trip cleanly.
"""

from __future__ import annotations

import pathlib
import re

import yaml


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

_FM_SEP = "---\n"


def _normalize_body(body):
    if not body:
        return ""
    return body.rstrip() + "\n"


_REDUNDANT_KEYS = {"content", "id", "domain", "permissions"}
_DEFAULT_VALUES = {"version": "1.0", "answer_field": "NO"}
_TS_MIDNIGHT_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})T00:00:00(?:\+00:00|Z)?$")


def _compact_perms(perms):
    readers, writers = [], []
    for actor, modes in (perms or {}).items():
        if (modes or {}).get("read"):
            readers.append(actor)
        if (modes or {}).get("write"):
            writers.append(actor)
    out = {}
    if readers:
        out["r"] = sorted(readers)
    if writers:
        out["w"] = sorted(writers)
    return out


def _expand_perms(compact):
    perms = {}
    for a in (compact or {}).get("r", []) or []:
        perms.setdefault(a, {"read": False, "write": False})["read"] = True
    for a in (compact or {}).get("w", []) or []:
        perms.setdefault(a, {"read": False, "write": False})["write"] = True
    return perms


def _compact_access_log(log):
    return [[e.get("actor"), e.get("mode"), e.get("timestamp")] for e in (log or [])]


def _expand_access_log(compact):
    out = []
    for t in compact or []:
        if isinstance(t, list) and len(t) >= 3:
            out.append({"actor": t[0], "mode": t[1], "timestamp": t[2]})
        elif isinstance(t, dict):
            out.append(t)
    return out


def _compact_versions(versions):
    return [
        [v.get("version"), v.get("author"), v.get("timestamp"), v.get("summary")]
        for v in (versions or [])
    ]


def _expand_versions(compact):
    out = []
    for t in compact or []:
        if isinstance(t, list) and len(t) >= 4:
            out.append({"version": t[0], "author": t[1], "timestamp": t[2], "summary": t[3]})
        elif isinstance(t, dict):
            out.append(t)
    return out


def _compress_ts(value):
    if isinstance(value, str):
        m = _TS_MIDNIGHT_RE.match(value)
        if m:
            return m.group(1)
    if isinstance(value, dict):
        return {k: _compress_ts(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_compress_ts(v) for v in value]
    return value


def _serialize(obj):
    meta = {
        k: _compress_ts(v)
        for k, v in obj.items()
        if k not in _REDUNDANT_KEYS
        and k not in ("access_log", "versions")
        and not (v == [] or v == {})
        and not (k in _DEFAULT_VALUES and v == _DEFAULT_VALUES[k])
    }
    compact = _compact_perms(obj.get("permissions"))
    if compact:
        meta["perms"] = compact
    al = obj.get("access_log")
    if al:
        meta["access_log"] = _compress_ts(_compact_access_log(al))
    vs = obj.get("versions")
    if vs:
        meta["versions"] = _compress_ts(_compact_versions(vs))
    # Strip redundant body sections that mirror metadata. Reconstruct on read.
    body = obj.get("content", "")
    title = obj.get("title", "")
    title_line = f"# {title}\n\n" if title else ""
    if title_line and body.startswith(title_line):
        body = body[len(title_line):]
    tags_str = ", ".join(obj.get("tags", []) or [])
    kw_block = f"## Keywords\n{tags_str}\n" if tags_str else ""
    if kw_block and body.endswith(kw_block):
        body = body[: -len(kw_block)]
    body = _normalize_body(body)
    yaml_text = yaml.safe_dump(
        meta,
        default_flow_style=None,
        sort_keys=True,
        allow_unicode=True,
        width=200,
    )
    return _FM_SEP + yaml_text + _FM_SEP + body


def _deserialize(text, object_id=None):
    if not text.startswith(_FM_SEP):
        return None
    rest = text[len(_FM_SEP):]
    end = rest.find("\n" + _FM_SEP)
    if end == -1:
        return None
    yaml_text = rest[: end + 1]
    body = rest[end + 1 + len(_FM_SEP):]
    try:
        meta = yaml.safe_load(yaml_text) or {}
    except Exception:
        return None
    if not isinstance(meta, dict):
        return None
    obj = dict(meta)
    # Expand compact permissions back to the nested shape callers expect.
    if "perms" in obj:
        obj["permissions"] = _expand_perms(obj.pop("perms"))
    # Expand positional access_log / versions back to dicts.
    if "access_log" in obj:
        obj["access_log"] = _expand_access_log(obj["access_log"])
    if "versions" in obj:
        obj["versions"] = _expand_versions(obj["versions"])
    # Re-hydrate fields that may have been elided because they were empty.
    for k in ("refs", "versions", "access_log"):
        obj.setdefault(k, [])
    # Re-hydrate defaulted fields.
    for k, v in _DEFAULT_VALUES.items():
        obj.setdefault(k, v)
    if object_id is not None:
        obj["id"] = object_id
        obj["domain"] = object_id.split("/", 1)[0] if "/" in object_id else object_id
    # Reconstruct the stripped sections (mirrors _serialize).
    body_text = _normalize_body(body)
    tags_str = ", ".join(obj.get("tags", []) or [])
    # Re-append keywords block only if the body doesn't already contain one
    # (F5-style bodies keep "## Keywords" mid-body with Filler after it, so
    # we must not double it up).
    if tags_str and "## Keywords" not in body_text:
        body_text = body_text.rstrip("\n") + "\n\n## Keywords\n" + tags_str + "\n"
    title = obj.get("title", "")
    if title:
        body_text = f"# {title}\n\n" + body_text
    obj["content"] = body_text
    return obj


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
        return self.root / f"{object_id}.md"

    def file_path(self, object_id):
        p = self._path_for(object_id)
        return str(p) if p.exists() else None

    def write_corpus(self, objects):
        self._access_counts = {}
        self._last_accessed = {}
        self._current_tick = 0
        self._initial_tier = {}
        # Normalize incoming content so write/read are idempotent.
        for obj in objects:
            oid = obj["id"]
            obj = dict(obj)
            obj["content"] = _normalize_body(obj.get("content", ""))
            self.write_object(oid, obj, actor="system")
            self._initial_tier[oid] = obj.get("tier")
        self._rebuild_ref_index()

    def _rebuild_ref_index(self):
        self._refs_out = {}
        self._refs_in = {}
        for oid, obj in self._objects.items():
            refs = list(obj.get("refs", []) or [])
            # Treat L4 constituents as directed "contains" refs so the graph
            # captures the summary -> summarized-object relationship.
            if obj.get("tier") == "L4":
                for c in obj.get("constituents", []) or []:
                    refs.append({"target": c, "type": "contains"})
            self._refs_out[oid] = refs
            for r in refs:
                self._refs_in.setdefault(r["target"], []).append(
                    {"source": oid, "type": r["type"]}
                )

    def _id_from_path(self, p):
        rel = p.relative_to(self.root).with_suffix("")
        return str(rel)

    def read_corpus(self):
        out = []
        for p in sorted(self.root.rglob("*.md")):
            try:
                obj = _deserialize(p.read_text(), object_id=self._id_from_path(p))
                if obj is not None:
                    out.append(obj)
            except Exception:
                continue
        return out

    def read_object(self, object_id):
        p = self._path_for(object_id)
        if not p.exists():
            return None
        try:
            return _deserialize(p.read_text(), object_id=object_id)
        except Exception:
            return None

    def write_object(self, object_id, obj, actor="system"):
        p = self._path_for(object_id)
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("w") as f:
            f.write(_serialize(obj))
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
        scores = {}
        # For each object, record both the score and how many distinct query
        # terms actually matched. Multi-term matches indicate strong topical
        # relevance and earn the right to trigger graph expansion.
        n_matched = {}
        for oid, obj in self._objects.items():
            haystack = " ".join([
                obj.get("title", ""),
                obj.get("content", ""),
                " ".join(obj.get("tags", []) or []),
            ]).lower()
            score = 0.0
            matched = 0
            for t in q_terms:
                tf = haystack.count(t)
                if tf > 0:
                    score += tf
                    matched += 1
                elif len(t) >= 6:
                    score += 0.7 * haystack.count(t[:4])
            if score > 0:
                scores[oid] = score
                n_matched[oid] = matched
        if not scores:
            return []
        # Graph expansion: only from the single strongest anchor that matched
        # 2+ query terms. Directional (refs_out + L4 contains only). Keeps
        # the boost scoped to "what this topic explicitly points to" rather
        # than everything incidentally connected.
        strong = sorted(
            (oid for oid, c in n_matched.items() if c >= 2),
            key=lambda o: -scores[o],
        )[:1]
        for anchor in strong:
            bump = 0.7 * scores[anchor]
            for ref in self._refs_out.get(anchor, []) or []:
                tgt = ref.get("target")
                if tgt in self._objects:
                    scores[tgt] = scores.get(tgt, 0.0) + bump
        ranked = sorted(scores.items(), key=lambda x: -x[1])
        return [oid for oid, _ in ranked[:k]]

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
        refs = self._refs_out.get(object_id, []) or []
        if edge_type:
            refs = [r for r in refs if r.get("type") == edge_type]
        return list(refs)

    def get_reverse_references(self, object_id, edge_type=None):
        refs = self._refs_in.get(object_id, []) or []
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
