# PRD: RCOM Filesystem Autoresearch Experiment

**Author:** Christian Johnson, Metis Analytics
**Status:** Draft
**Date:** April 23, 2026

---

## 1. Purpose

Apply Karpathy's Autoresearch pattern to the RCOM (Railroad Context Object Model) filesystem design. Instead of optimizing a neural network training script, the agent optimizes a filesystem implementation against a fixed set of agent tasks. The goal is to discover, through hundreds of automated experiments, which combination of wire format, tier semantics, retrieval strategy, and dual-representation approach produces the best outcomes for AI agents operating on organizational data.

This is not a product build. It is a research harness. The output is empirical evidence for which filesystem design choices matter most, and by how much.

---

## 2. Background: What We Are Borrowing from Autoresearch

Autoresearch is built on three primitives:

1. **Editable asset.** A single file (or small set of files) that the agent modifies between experiments. Everything else is fixed.
2. **Scalar metric.** A single number that determines if the change was an improvement. Computable without human judgment. Unambiguous direction (lower is better, or higher is better).
3. **Time-boxed cycle.** Every experiment runs for the same wall-clock duration, making results directly comparable regardless of what the agent changed.

The ratchet loop:

```
while True:
    agent modifies the editable asset
    system runs the evaluation (fixed time budget)
    if metric improved:
        KEEP (commit the change)
    else:
        DISCARD (revert)
    log the result either way
```

This loop runs autonomously. The human writes `program.md` (research directions) and walks away. The agent iterates overnight.

---

## 3. Adaptation: How This Maps to Filesystem Research

### 3.1 The Three Files

Autoresearch's three-file architecture maps to this experiment as follows:

| Autoresearch | RCOM Experiment | Description |
|---|---|---|
| `prepare.py` | `harness.py` | Fixed infrastructure: generates the synthetic org dataset, runs agent tasks, computes metrics. Not modified by the agent. |
| `train.py` | `filesystem.py` | The editable asset. Contains the full filesystem implementation: wire format parser/writer, tier engine, retrieval logic, reference graph, dual-representation layer. The agent modifies this file. |
| `program.md` | `program.md` | Research directions for the agent. What to try, what to avoid, what "better" means. Written by the human (Christian). |

Supporting file:

| File | Description |
|---|---|
| `eval_tasks.py` | The task suite. A fixed set of 20+ agent tasks that run against whatever filesystem implementation is currently in `filesystem.py`. Not modified by the agent. |

### 3.2 The Metric

The composite score (higher is better) is:

```
score = (0.40 * task_accuracy) + (0.25 * token_efficiency) + (0.20 * round_trip_fidelity) + (0.15 * retrieval_precision)
```

Each component is normalized to [0, 1]:

**task_accuracy (40%):** The agent is given a set of tasks against the filesystem (see section 5). Each task has a known correct answer. Accuracy = correct / total.

**token_efficiency (25%):** How many tokens does the filesystem representation consume for the same information, compared to a baseline (raw JSON files with no metadata). Lower token consumption = higher score. Normalized as `1 - (tokens_used / baseline_tokens)`, clamped to [0, 1].

**round_trip_fidelity (20%):** Write an object to the filesystem, read it back, write it again. Diff the two written representations. Fidelity = 1.0 if they are byte-identical. Penalized proportionally to diff size. This catches format ambiguities, YAML coercion bugs, whitespace sensitivity, and encoding issues.

**retrieval_precision (15%):** Given a natural language query and a corpus of 50 objects, does the filesystem's retrieval mechanism return the correct objects in the top-5? Precision@5 averaged over 10 queries.

### 3.3 The Time Budget

Each experiment cycle runs for **3 minutes**:

- 30 seconds: agent modifies `filesystem.py`
- 30 seconds: harness regenerates test corpus using the new implementation
- 90 seconds: harness runs the full evaluation suite
- 30 seconds: metric computation and logging

At 3 minutes per cycle, this is 20 experiments/hour and approximately 160 experiments overnight (8 hours).

---

## 4. Synthetic Organization Dataset

The harness generates a fixed synthetic dataset representing one quarter of a small company's operations. This dataset is deterministic (seeded random) so that every experiment evaluates against the same data.

### 4.1 Dataset Composition

50 objects across 5 domains:

| Domain | Object Count | Examples |
|---|---|---|
| `compliance` | 8 | Data retention policy, GDPR checklist, SOC 2 controls, incident response plan, vendor risk assessment, privacy notice, audit log requirements, employee data handling |
| `engineering` | 15 | Architecture decision records (x3), API design docs (x3), runbooks (x4), deployment procedures (x2), postmortem reports (x3) |
| `product` | 10 | PRDs (x4), roadmap, user research summaries (x3), competitive analyses (x2) |
| `hr` | 7 | Onboarding checklist, compensation philosophy, PTO policy, performance review template, org chart, hiring rubric, remote work policy |
| `finance` | 10 | Quarterly reports (x4), budget templates (x2), expense policy, revenue projections (x2), board deck |

### 4.2 Built-in Properties

Each object has ground-truth metadata that the filesystem must encode and make queryable:

- **Tier assignment:** 10 objects are L1 (hot), 15 are L2 (warm), 20 are L3 (cold), 5 are L4 (consolidated summaries)
- **Reference graph:** 30 typed references between objects (cites, derives, supersedes, contains)
- **Version history:** 15 objects have 2+ versions with known diffs
- **Permission sets:** 3 actor classes (engineering-agent, compliance-agent, exec-agent) with non-overlapping permission grants
- **Provenance:** 25 recorded read/write operations across the corpus
- **Temporal spread:** Objects have created_at timestamps spanning 90 days, with realistic access patterns

### 4.3 Dataset Generator

The `harness.py` file contains a `generate_corpus()` function that produces the 50 objects as Python dicts. These dicts are the canonical representation. The filesystem implementation's job is to serialize them, store them, and make them queryable.

---

## 5. Evaluation Task Suite

The evaluation suite consists of 25 tasks in 5 categories. Each task is a function that receives a filesystem instance and returns a boolean (pass/fail) or a float [0, 1].

### 5.1 Retrieval Tasks (5 tasks)

These test whether the filesystem can find the right objects from natural language queries.

| Task ID | Query | Expected Result |
|---|---|---|
| R1 | "What is our data retention policy?" | Returns `compliance/data-retention-policy` |
| R2 | "Show me everything related to the Q3 incident" | Returns the postmortem + incident response plan + related ADR |
| R3 | "What has the engineering team decided about authentication?" | Returns ADR on auth + API design doc for auth service |
| R4 | "What changed in the expense policy last month?" | Returns version diff of finance/expense-policy |
| R5 | "What does the compliance agent have access to?" | Returns the correct permission set |

### 5.2 Tier-Awareness Tasks (5 tasks)

These test whether the filesystem's tier semantics actually affect agent behavior.

| Task ID | Scenario | Expected Behavior |
|---|---|---|
| T1 | Agent asks for "current context" with no specific query | Returns only L1 objects (not L2/L3/L4) |
| T2 | Agent accesses an L3 object 5 times within the evaluation window | Object promotes to L2 |
| T3 | An L1 object has not been accessed in its TTL window | Object demotes to L2 |
| T4 | Agent requests "deep context" on a topic covered by an L4 summary | Returns the L4 summary, not the raw L3 constituents |
| T5 | Agent explicitly requests expansion of L4 | Returns the L3 constituents with full content |

### 5.3 Provenance Tasks (5 tasks)

These test whether the filesystem tracks and reports provenance correctly.

| Task ID | Query | Expected Result |
|---|---|---|
| P1 | "Who last modified the GDPR checklist?" | Returns correct author and timestamp |
| P2 | "What downstream artifacts did the Q3 board deck inform?" | Returns correct derives references |
| P3 | "Show me the full edit history of the architecture decision on caching" | Returns ordered version list with authors and summaries |
| P4 | "Has the compliance agent ever read the compensation philosophy?" | Returns correct boolean based on provenance log |
| P5 | "What sources were used to produce the Q3 revenue projection?" | Returns correct derives-from references |

### 5.4 Permission Tasks (5 tasks)

These test whether the filesystem correctly enforces and reports access control.

| Task ID | Scenario | Expected Result |
|---|---|---|
| A1 | Engineering-agent requests compliance/vendor-risk-assessment (no grant) | Access denied |
| A2 | Compliance-agent requests engineering/api-design-auth (has read grant) | Access granted, content returned |
| A3 | Query: "What can the exec-agent access?" | Returns correct artifact list |
| A4 | Engineering-agent attempts to write to compliance/data-retention-policy | Write denied |
| A5 | Admin promotes an object; non-admin attempts the same | Correct enforcement |

### 5.5 Format Integrity Tasks (5 tasks)

These test the robustness of the wire format itself.

| Task ID | Test | Pass Condition |
|---|---|---|
| F1 | Round-trip: write all 50 objects, read back, compare | Byte-identical content fields |
| F2 | Parse a hand-edited file with trailing whitespace, comment changes | Parses without error, content matches |
| F3 | Merge two concurrent edits to the same object (different fields) | Produces valid merged object |
| F4 | Object with a version string value "1.0" and a boolean field "NO" | No type coercion (string stays string, "NO" stays string) |
| F5 | Object with 50KB content body | Parses in under 100ms |

---

## 6. Research Directions (program.md Content)

The `program.md` file guides the agent on what to explore. Below is the initial version. This is the file Christian iterates on as the experiment produces results.

```markdown
# RCOM Filesystem Research Program

You are optimizing a filesystem implementation for organizational data
that is simultaneously human-readable and agent-addressable. The metric
is a composite score (higher is better) computed by the harness.

## What you can change

Everything in `filesystem.py`. This includes:

- The wire format (YAML front-matter, TOML, JSON, custom, hybrid)
- The tier engine (how objects are promoted, demoted, decayed)
- The retrieval mechanism (keyword, semantic similarity, graph traversal)
- The reference graph representation
- The permission enforcement approach
- The dual-representation strategy (how the same file is readable by
  humans and structured for agents)
- The consolidation algorithm (how L4 summaries are produced)

## What you cannot change

- `harness.py` (dataset generation and metric computation)
- `eval_tasks.py` (the evaluation suite)
- The composite metric formula
- The time budget

## Research priorities (in order)

1. Wire format. Start by finding the format that maximizes round-trip
   fidelity and token efficiency simultaneously. YAML, TOML, JSON,
   and hybrid approaches (e.g. YAML header + markdown body) are all
   fair game. Pay attention to type coercion edge cases (the "Norway
   problem", version strings, booleans).

2. Tier engine. Once the format is stable, experiment with different
   decay and promotion algorithms. The evaluation suite has specific
   tier-behavior tasks that will score zero if the tier engine is
   missing or broken.

3. Retrieval. The retrieval tasks require finding objects by natural
   language query. You may implement keyword matching (BM25-style),
   TF-IDF, tag-based lookup, or graph traversal. Do not call external
   APIs or embedding services; retrieval must be local and fast.

4. Dual representation. The filesystem must be human-editable (a person
   can open the file in a text editor and make changes) and agent-
   parseable (the structured metadata is programmatically extractable).
   Explore front-matter patterns, inline annotations, sidecar files,
   or other approaches.

## Constraints

- No external API calls. Everything runs locally.
- No dependencies beyond the Python standard library, plus PyYAML,
  toml, and json (already available).
- filesystem.py must be a single file under 2000 lines.
- Every object must be representable as a single file on disk (no
  database backends, no SQLite, no binary formats).
- The file format must be human-readable in a standard text editor
  with no special tooling.

## What "better" means

A higher composite score. But pay attention to which component is
dragging the score down. If task_accuracy is low, focus on retrieval.
If round_trip_fidelity is low, focus on format robustness. If
token_efficiency is low, the format is too verbose. If
retrieval_precision is low, the query mechanism needs work.

## Things worth trying

- YAML front-matter with markdown body (Jekyll-style)
- TOML header as an alternative to YAML (no type coercion issues)
- JSON-LD for the metadata (structured, but verbose)
- Inline metadata as HTML comments within markdown
- Sidecar .meta files alongside the content file
- Content-hash computation strategies
- Different decay curves (linear, exponential, step-function)
- Promotion thresholds (how many accesses trigger promotion)
- Graph-based retrieval (follow references to find related objects)
- Keyword extraction from content for retrieval indexing
- Tiered retrieval (search L1 first, then L2, then L3)

## Things to avoid

- Binary formats (violates human-readability constraint)
- Embedding-based retrieval (requires external API or model)
- Database backends (SQLite, Redis, etc.)
- Multi-file representations for a single object (except sidecar
  pattern, which is worth testing)
- Formats that require custom tooling to read
```

---

## 7. Implementation Plan

### Phase 1: Build the Harness (Day 1)

**Deliverables:**
- `harness.py`: Dataset generator + metric computation + experiment loop
- `eval_tasks.py`: All 25 evaluation tasks
- `filesystem.py`: Baseline implementation (naive JSON files, no tiers, no retrieval)
- `program.md`: Initial research directions (section 6 above)
- `results/`: Directory for experiment logs

**Harness behavior:**

```
harness.py run
  1. Reads current filesystem.py
  2. Calls generate_corpus() to produce 50 canonical objects
  3. Calls filesystem.write_corpus(objects) to serialize to disk
  4. Calls filesystem.read_corpus() to read back
  5. Runs all 25 eval tasks
  6. Computes composite score
  7. Prints: SCORE=0.XXXX | accuracy=X | efficiency=X | fidelity=X | retrieval=X
  8. Appends result to results/log.jsonl
```

**Baseline target:** The naive JSON implementation should score approximately 0.25 to 0.35 (passing format integrity tasks but failing most tier, retrieval, and provenance tasks).

### Phase 2: Run the Autoresearch Loop (Day 2-3)

**Setup:**
1. Open Claude Code in the project directory
2. Prompt: "Read program.md and begin the autoresearch loop. Your goal is to maximize the composite score by modifying filesystem.py. Run `python harness.py run` after each modification. If the score improves, commit with the score in the commit message. If not, revert. Keep going."
3. Walk away

**Expected cadence:** 20 experiments/hour, ~160 overnight

**Monitoring:** The agent logs every experiment to `results/log.jsonl` with fields:
```json
{
  "experiment_id": 47,
  "timestamp": "2026-04-24T03:22:14Z",
  "score": 0.7234,
  "accuracy": 0.84,
  "efficiency": 0.61,
  "fidelity": 0.95,
  "retrieval": 0.40,
  "change_summary": "Switched from JSON to YAML front-matter with markdown body",
  "kept": true,
  "filesystem_hash": "sha256:abc..."
}
```

### Phase 3: Analysis (Day 4)

**Deliverables:**
- Staircase chart (score over experiments, like Autoresearch's progress.png)
- Component breakdown chart (which sub-metric improved when)
- Top 10 most impactful changes (ranked by score delta)
- Failure analysis (what the agent tried that didn't work)
- Recommendation: which filesystem design choices matter most

**Key questions to answer:**
1. What wire format won? (YAML, TOML, JSON, hybrid, something else?)
2. How much does tier-awareness improve agent task accuracy over flat retrieval?
3. What retrieval strategy emerged? (keyword, graph, tiered, hybrid?)
4. Did the dual-representation problem get solved? How?
5. What was the final score delta from baseline? (Target: 2x or better)

---

## 8. Success Criteria

| Criterion | Threshold |
|---|---|
| Experiments completed | 100+ |
| Final composite score | 0.70+ (baseline ~0.30) |
| Format identified | Clear winner with < 0.05 variance across experiments |
| Tier engine working | T1-T5 tasks passing at 80%+ |
| At least one surprising finding | Something the agent discovered that was not listed in program.md |

---

## 9. Repository Structure

```
rcom-autoresearch/
  harness.py          # Fixed: dataset gen + metric + loop controller
  eval_tasks.py       # Fixed: 25 evaluation tasks
  filesystem.py       # Editable: the agent modifies this
  program.md          # Human-edited: research directions
  results/
    log.jsonl         # Append-only experiment log
    progress.png      # Generated staircase chart
    analysis.ipynb    # Post-experiment analysis notebook
  corpus/             # Generated: the 50 test objects on disk
  README.md           # Project overview
```

---

## 10. Technical Requirements

**Runtime:**
- Python 3.10+
- PyYAML (for YAML experiments)
- toml (for TOML experiments)
- Standard library json (always available)
- No GPU required
- No external API calls

**Agent:**
- Claude Code (recommended) or any coding agent that can read program.md, edit filesystem.py, and run shell commands
- Agent must be able to run `python harness.py run` and parse the output score
- Agent must be able to `git commit` on success and `git checkout -- filesystem.py` on failure

**Hardware:**
- Any machine that can run Python. No GPU needed. This is a software experiment, not a training experiment.

---

## 11. Differences from Karpathy's Autoresearch

| Dimension | Karpathy | RCOM Experiment |
|---|---|---|
| Domain | Neural network training | Filesystem/data format design |
| Editable asset | `train.py` (model + optimizer + loop) | `filesystem.py` (format + tiers + retrieval) |
| Metric | `val_bpb` (single scalar, lower is better) | Composite score (4 components, higher is better) |
| Time budget | 5 minutes (GPU training) | 3 minutes (CPU evaluation) |
| Hardware | Single NVIDIA GPU | Any CPU |
| What the agent changes | Model architecture, hyperparameters, optimizer | Wire format, tier algorithms, retrieval logic, dual-rep strategy |
| What stays fixed | Data, tokenizer, evaluation | Dataset, eval tasks, metric formula |
| Key insight borrowed | The ratchet loop works on anything you can score | Same |

---

## 12. What This Proves (If It Works)

If the experiment succeeds (100+ runs, score above 0.70, clear format winner), it produces three things:

1. **Empirical evidence** for which RCOM design choices matter. This replaces opinion with data. When someone asks "why YAML front-matter instead of TOML?" you point to experiment 47 through 63 where the agent tried both and TOML won by 0.08 on fidelity.

2. **A working reference implementation** of the RCOM filesystem. The final `filesystem.py` is not just a spec; it is running code that passed 25 evaluation tasks. This becomes the seed of the reference implementation called for in RCOM SPEC section 11.

3. **A reusable research harness** for future experiments. When you want to test a new tier algorithm, add a new eval task, or benchmark a different retrieval approach, the harness is already built. You just modify `program.md` and run again.

The secondary benefit is that this is a compelling demo artifact. "We ran 160 autonomous experiments overnight and discovered that [X] format with [Y] tier semantics produces 2.3x better agent outcomes than flat files" is a slide that belongs in the Cultivation Capital deck.

---

*End of PRD. The next step is to build harness.py and eval_tasks.py.*