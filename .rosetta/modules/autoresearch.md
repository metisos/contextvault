# Module: autoresearch

> Phase 1 ratchet loop — completed Python experiment that produced the validated RCOM file format. Karpathy-style empirical optimization with a fixed harness and a single editable asset.

## Status

**Complete.** Final composite score **0.8324** (baseline 0.28). 27 experiments. Format writeup in `docs/RCOM_FORMAT.md`. Full experiment log in `results/log.jsonl`.

The format produced here ports forward into the production prototype's `proto/src/format.ts`. Don't redesign it without empirical evidence.

## What's in this module

| File | Role | Editable? |
|------|------|-----------|
| `filesystem.py` | The asset under optimization — wire format, retrieval, references, permissions, tiers, merge | **Yes — only this** |
| `harness.py` | Corpus generation, metric computation, runner, logger | **No — never modify** |
| `eval_tasks.py` | The 25-task evaluation suite | **No — never modify** |
| `program.md` | The agent's brief: what it could/couldn't change, the API contract, the metric breakdown | Reference only |
| `corpus/` | Generated corpus produced by the harness | Generated, don't edit |
| `results/log.jsonl` | Append-only experiment log (every attempt, kept or discarded, with the `filesystem.py` hash that produced it) | Append-only |

## The metric

Composite score, higher is better:
```
0.40 * task_accuracy + 0.25 * token_efficiency + 0.20 * round_trip_fidelity + 0.15 * retrieval_precision
```
Per `program.md` §"What 'better' means": if `task_accuracy` is low, focus on retrieval / tiers / provenance / permissions; if `round_trip_fidelity` is low, focus on format robustness; if `token_efficiency` is low, the format is too verbose; if `retrieval_precision` is low, fix the query mechanism.

## The API contract

`eval_tasks.py` calls these methods on a `Filesystem` instance — internals can change, signatures must hold:

```
Filesystem(root_dir)
write_corpus(objects)              read_corpus()
write_object(id, obj, actor)       read_object(id)
retrieve(query, k, actor)
list_by_tier(tier)                 get_tier(id)
access(id, actor)                  tick(ticks)
expand_summary(id)
get_provenance(id)                 get_versions(id)
get_references(id, edge_type)      get_reverse_references(id, edge_type)
can_read(actor, id)   can_write(actor, id)   can_promote(actor, id)
list_accessible(actor)
merge(id, edits_a, edits_b)
file_path(id)
```

## The winning format (final state of filesystem.py)

- YAML front-matter + markdown body (Jekyll-style)
- Flow style for short collections
- Compact `perms:{r,w}` actor lists
- Positional tuples for `versions` and `access_log`
- Default-valued field elision
- H1 title and trailing `## Keywords` section stripped from body, reconstructed on read
- ID and domain derived from filename
- Midnight-UTC timestamps compressed to `YYYY-MM-DD`
- Empty fields omitted from front-matter

Retrieval pipeline: substring match + stopword filter + 4-char fallback prefix + graph boost from a single strong-anchor (≥2 term matches, 0.7x weight on `refs_out`).

## The ratchet loop (per program.md)

1. Read this file and the latest entries in `results/log.jsonl`.
2. Form a hypothesis about a change to `filesystem.py` that should move a specific component of the score.
3. Edit `filesystem.py`.
4. Run `python harness.py run`. Parse the `SCORE=...` line.
5. If the score improved: `git add filesystem.py && git commit -m "exp N: <change> score=<new>"`.
6. If not: `git checkout -- filesystem.py`. The harness already logged the attempt to `results/log.jsonl`.
7. Repeat.

## Constraints (frozen, don't violate)

- No external API calls. No embeddings. No DB backends.
- Stdlib + PyYAML / toml / json only.
- `filesystem.py` must be a single file under 2000 lines (currently 431).
- Every object representable as a single file on disk (sidecar `.meta` allowed). No binary.

## Autoresearch continuation (planned, not started)

`newprd.md` §10 sketches a Phase 2: editable asset becomes `engine.py` (the production graph engine), tier tasks removed, new tasks **G1–G7** (graph traversal) and **S1–S3** (sync) added, metric reweighted to `0.35*task + 0.25*retrieval + 0.20*fidelity + 0.20*tokens`. Carry-forward from Phase 1: YAML format, retrieval pipeline, field-level merge.

## Gotchas

- The constraints in `program.md` (single-file, no SQLite, no binary) are **Phase 1 only**. The production prototype intentionally drops them.
- `results/log.jsonl` has every attempt including discarded ones — don't trust the line count as "experiments kept." Filter by hash against `git log` if you need committed-only.
- `harness.py` and `eval_tasks.py` are 729 + 370 lines respectively — large for "fixed harness." Don't touch them; if a bug surfaces, document it as a metric-validity caveat rather than patching.
