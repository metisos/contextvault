"""Evaluation task suite for the RCOM filesystem experiment.

DO NOT MODIFY this file during the ratchet loop. It defines the 25 tasks
and the retrieval-precision computation used by harness.py.

Each task function receives (fs, objects) and returns a float in [0, 1].
run_all_tasks returns a list of {task_id, category, score, detail} dicts.
"""

from __future__ import annotations

import time
from typing import Iterable


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _set_precision_recall(got: Iterable[str], expected: Iterable[str]) -> float:
    got_s = set(got)
    exp_s = set(expected)
    if not exp_s:
        return 1.0 if not got_s else 0.0
    tp = len(got_s & exp_s)
    precision = tp / len(got_s) if got_s else 0.0
    recall = tp / len(exp_s)
    if precision + recall == 0:
        return 0.0
    return 2 * precision * recall / (precision + recall)


def _precision_at_k(got: Iterable[str], expected: Iterable[str], k: int = 5) -> float:
    got_list = list(got)[:k]
    exp_s = set(expected)
    if not exp_s:
        return 0.0
    relevant = sum(1 for oid in got_list if oid in exp_s)
    return relevant / min(k, len(exp_s))


def _by_id(objects, oid):
    for o in objects:
        if o.get("id") == oid:
            return o
    return None


# ---------------------------------------------------------------------------
# Retrieval tasks (R1-R5)
# ---------------------------------------------------------------------------

def task_R1(fs, objects):
    res = fs.retrieve("What is our data retention policy?", k=5)
    return 1.0 if "compliance/data-retention-policy" in res else 0.0


def task_R2(fs, objects):
    res = fs.retrieve("Show me everything related to the Q3 incident", k=5)
    expected = {
        "engineering/postmortem-q3-incident",
        "compliance/incident-response-plan",
        "engineering/adr-002-caching",
    }
    hits = sum(1 for e in expected if e in res)
    return hits / len(expected)


def task_R3(fs, objects):
    res = fs.retrieve("What has the engineering team decided about authentication?", k=5)
    expected = {"engineering/adr-001-auth", "engineering/api-design-auth"}
    hits = sum(1 for e in expected if e in res)
    return hits / len(expected)


def task_R4(fs, objects):
    res = fs.retrieve("What changed in the expense policy last month?", k=5)
    return 1.0 if "finance/expense-policy" in res else 0.0


def task_R5(fs, objects):
    got = fs.list_accessible("compliance-agent")
    expected = {
        o["id"] for o in objects
        if o.get("permissions", {}).get("compliance-agent", {}).get("read")
    }
    return _set_precision_recall(got, expected)


# ---------------------------------------------------------------------------
# Tier-awareness tasks (T1-T5)
# ---------------------------------------------------------------------------

def task_T1(fs, objects):
    got = set(fs.list_by_tier("L1"))
    expected = {o["id"] for o in objects if o.get("tier") == "L1"}
    return _set_precision_recall(got, expected)


def task_T2(fs, objects):
    # Access an L3 object 5 times; expect promotion to L2.
    target = "engineering/runbook-database-failover"
    if _by_id(objects, target) is None:
        return 0.0
    for _ in range(5):
        fs.access(target, actor="engineering-agent")
    tier = fs.get_tier(target)
    return 1.0 if tier == "L2" else 0.0


def task_T3(fs, objects):
    # L1 object not accessed within TTL window; expect demotion to L2.
    target = "engineering/deployment-production"
    if _by_id(objects, target) is None:
        return 0.0
    fs.tick(100)
    tier = fs.get_tier(target)
    return 1.0 if tier == "L2" else 0.0


def task_T4(fs, objects):
    # "Deep context" query on a topic covered by an L4 summary returns the summary.
    res = fs.retrieve("recent production incidents summary", k=3)
    return 1.0 if "engineering/summary-incidents" in res else 0.0


def task_T5(fs, objects):
    expanded = fs.expand_summary("engineering/summary-incidents")
    if not expanded:
        return 0.0
    expanded_ids = {e.get("id") for e in expanded}
    expected = {
        "engineering/postmortem-q3-incident",
        "engineering/postmortem-cache-invalidation",
        "engineering/postmortem-billing-outage",
    }
    hits = len(expanded_ids & expected)
    return hits / len(expected)


# ---------------------------------------------------------------------------
# Provenance tasks (P1-P5)
# ---------------------------------------------------------------------------

def task_P1(fs, objects):
    versions = fs.get_versions("compliance/gdpr-checklist")
    if not versions:
        return 0.0
    latest = versions[-1]
    return 1.0 if latest.get("author") == "bob@metis" else 0.0


def task_P2(fs, objects):
    revs = fs.get_reverse_references("finance/board-deck-q3", edge_type="derives")
    got = {r.get("source") for r in revs}
    expected = {
        "product/roadmap-2026",
        "finance/revenue-projection-q3",
        "finance/budget-template-eng",
        "finance/budget-template-ga",
    }
    return _set_precision_recall(got, expected)


def task_P3(fs, objects):
    versions = fs.get_versions("engineering/adr-002-caching")
    if not versions or len(versions) < 2:
        return 0.0
    # Ordered by timestamp ascending.
    ordered = all(
        versions[i].get("timestamp", "") <= versions[i + 1].get("timestamp", "")
        for i in range(len(versions) - 1)
    )
    has_authors = all(v.get("author") for v in versions)
    return 1.0 if (ordered and has_authors and len(versions) >= 3) else (0.5 if ordered and has_authors else 0.0)


def task_P4(fs, objects):
    prov = fs.get_provenance("hr/compensation-philosophy")
    hit = any(
        e.get("actor") == "compliance-agent" and e.get("mode") == "read"
        for e in prov
    )
    return 1.0 if hit else 0.0


def task_P5(fs, objects):
    refs = fs.get_references("finance/revenue-projection-q3", edge_type="derives")
    got = {r.get("target") for r in refs}
    expected = {
        "finance/board-deck-q3",
        "finance/quarterly-q3-2026",
        "finance/quarterly-q2-2026",
    }
    return _set_precision_recall(got, expected)


# ---------------------------------------------------------------------------
# Permission tasks (A1-A5)
# ---------------------------------------------------------------------------

def task_A1(fs, objects):
    return 1.0 if not fs.can_read("engineering-agent", "compliance/vendor-risk-assessment") else 0.0


def task_A2(fs, objects):
    return 1.0 if fs.can_read("compliance-agent", "engineering/api-design-auth") else 0.0


def task_A3(fs, objects):
    got = fs.list_accessible("exec-agent")
    expected = {
        o["id"] for o in objects
        if o.get("permissions", {}).get("exec-agent", {}).get("read")
    }
    return _set_precision_recall(got, expected)


def task_A4(fs, objects):
    return 1.0 if not fs.can_write("engineering-agent", "compliance/data-retention-policy") else 0.0


def task_A5(fs, objects):
    admin_ok = fs.can_promote("admin", "product/roadmap-2026")
    nonadmin_denied = not fs.can_promote("engineering-agent", "product/roadmap-2026")
    return 1.0 if (admin_ok and nonadmin_denied) else 0.0


# ---------------------------------------------------------------------------
# Format integrity tasks (F1-F5)
# ---------------------------------------------------------------------------

def task_F1(fs, objects):
    # Round-trip: each object read back matches on content.
    matches = 0
    for o in objects:
        got = fs.read_object(o["id"])
        if got and got.get("content") == o.get("content"):
            matches += 1
    return matches / len(objects) if objects else 0.0


def task_F2(fs, objects):
    # Hand-edit a file: append trailing whitespace; file still parses and content matches.
    target = objects[0]
    path = fs.file_path(target["id"])
    if not path:
        return 0.0
    try:
        with open(path, "a") as f:
            f.write("   \n\n")
        got = fs.read_object(target["id"])
        return 1.0 if got and got.get("content") == target.get("content") else 0.0
    except Exception:
        return 0.0


def task_F3(fs, objects):
    target = objects[0]["id"]
    merged = fs.merge(target, {"tag_a": "a"}, {"tag_b": "b"})
    if not merged:
        return 0.0
    ok = merged.get("tag_a") == "a" and merged.get("tag_b") == "b"
    return 1.0 if ok else 0.0


def task_F4(fs, objects):
    # The Norway problem: version="1.0" and answer_field="NO" must stay strings.
    for o in objects[:3]:
        got = fs.read_object(o["id"])
        if got is None:
            return 0.0
        if not isinstance(got.get("version"), str) or got.get("version") != "1.0":
            return 0.0
        if not isinstance(got.get("answer_field"), str) or got.get("answer_field") != "NO":
            return 0.0
    return 1.0


def task_F5(fs, objects):
    # Large object parses in under 100ms.
    target = "finance/quarterly-q4-2025"
    start = time.perf_counter()
    got = fs.read_object(target)
    elapsed_ms = (time.perf_counter() - start) * 1000
    if got is None:
        return 0.0
    return 1.0 if elapsed_ms < 100 else max(0.0, 1.0 - (elapsed_ms - 100) / 400)


# ---------------------------------------------------------------------------
# Retrieval precision (separate 15% component)
# ---------------------------------------------------------------------------

RETRIEVAL_QUERIES = [
    ("data retention", ["compliance/data-retention-policy"]),
    ("authentication design",
     ["engineering/adr-001-auth", "engineering/api-design-auth"]),
    ("q3 production incident",
     ["engineering/postmortem-q3-incident", "compliance/incident-response-plan"]),
    ("expense reimbursement policy", ["finance/expense-policy"]),
    ("compensation philosophy", ["hr/compensation-philosophy"]),
    ("revenue projection Q3", ["finance/revenue-projection-q3"]),
    ("new hire onboarding", ["hr/onboarding-checklist"]),
    ("2026 product roadmap", ["product/roadmap-2026"]),
    ("runbook deploy oncall",
     ["engineering/runbook-deploy", "engineering/runbook-on-call",
      "engineering/runbook-incident-response", "engineering/runbook-database-failover"]),
    ("budget template",
     ["finance/budget-template-eng", "finance/budget-template-ga"]),
]


def compute_retrieval_precision(fs) -> float:
    scores = []
    for query, expected in RETRIEVAL_QUERIES:
        got = fs.retrieve(query, k=5)
        scores.append(_precision_at_k(got, expected, k=5))
    return sum(scores) / len(scores) if scores else 0.0


# ---------------------------------------------------------------------------
# Registry and runner
# ---------------------------------------------------------------------------

TASKS = [
    ("R1", "retrieval", task_R1),
    ("R2", "retrieval", task_R2),
    ("R3", "retrieval", task_R3),
    ("R4", "retrieval", task_R4),
    ("R5", "retrieval", task_R5),
    ("T1", "tier", task_T1),
    ("T2", "tier", task_T2),
    ("T3", "tier", task_T3),
    ("T4", "tier", task_T4),
    ("T5", "tier", task_T5),
    ("P1", "provenance", task_P1),
    ("P2", "provenance", task_P2),
    ("P3", "provenance", task_P3),
    ("P4", "provenance", task_P4),
    ("P5", "provenance", task_P5),
    ("A1", "permission", task_A1),
    ("A2", "permission", task_A2),
    ("A3", "permission", task_A3),
    ("A4", "permission", task_A4),
    ("A5", "permission", task_A5),
    ("F1", "format", task_F1),
    ("F2", "format", task_F2),
    ("F3", "format", task_F3),
    ("F4", "format", task_F4),
    ("F5", "format", task_F5),
]
assert len(TASKS) == 25


def run_all_tasks(fs, objects):
    results = []
    for tid, category, fn in TASKS:
        try:
            score = float(fn(fs, objects))
        except Exception as e:
            score = 0.0
            results.append({
                "task_id": tid, "category": category,
                "score": 0.0, "error": repr(e)[:200],
            })
            continue
        score = max(0.0, min(1.0, score))
        results.append({"task_id": tid, "category": category, "score": round(score, 3)})
    return results
