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

## The stable API contract

`eval_tasks.py` calls specific methods on a `Filesystem` instance. You may
reimplement the internals however you like, but keep these method signatures
working:

- `Filesystem(root_dir: str)`
- `write_corpus(objects: list[dict]) -> None`
- `read_corpus() -> list[dict]`
- `read_object(object_id: str) -> dict | None`
- `write_object(object_id: str, obj: dict, actor: str = "system") -> bool`
- `retrieve(query: str, k: int = 5, actor: str = "system") -> list[str]`
- `list_by_tier(tier: str) -> list[str]`
- `get_tier(object_id: str) -> str | None`
- `access(object_id: str, actor: str = "system") -> dict | None`
- `tick(ticks: int = 1) -> None`
- `expand_summary(object_id: str) -> list[dict] | None`
- `get_provenance(object_id: str) -> list[dict]`
- `get_versions(object_id: str) -> list[dict]`
- `get_references(object_id: str, edge_type: str | None = None) -> list[dict]`
- `get_reverse_references(object_id: str, edge_type: str | None = None) -> list[dict]`
- `can_read(actor: str, object_id: str) -> bool`
- `can_write(actor: str, object_id: str) -> bool`
- `can_promote(actor: str, object_id: str) -> bool`
- `list_accessible(actor: str) -> list[str]`
- `merge(object_id: str, edits_a: dict, edits_b: dict) -> dict | None`
- `file_path(object_id: str) -> str | None`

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
  database backends, no SQLite, no binary formats). Sidecar .meta
  files are allowed.
- The file format must be human-readable in a standard text editor
  with no special tooling.

## What "better" means

A higher composite score. But pay attention to which component is
dragging the score down. If task_accuracy is low, focus on retrieval,
tiers, provenance, or permissions. If round_trip_fidelity is low,
focus on format robustness. If token_efficiency is low, the format
is too verbose. If retrieval_precision is low, the query mechanism
needs work.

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

## The ratchet loop

Between experiments:

1. Read this file and the latest entries in `results/log.jsonl`.
2. Form a hypothesis about a change to `filesystem.py` that should
   move a specific component of the score.
3. Edit `filesystem.py`.
4. Run `python harness.py run`. Parse the `SCORE=...` line.
5. If the score improved: `git add filesystem.py && git commit -m "exp N: <change> score=<new>"`.
6. If not: `git checkout -- filesystem.py`. Log the attempt anyway.
7. Repeat.

Every attempt (kept or discarded) is already appended to
`results/log.jsonl` by the harness, including the hash of the
filesystem.py that produced it.
