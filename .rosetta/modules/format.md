# Module: format

> The RCOM file format — a YAML front-matter + markdown body shape, validated empirically across 27 Phase 1 experiments. This is the wire format on disk and the FUSE-visible representation. Don't redesign without evidence.

## The shape

```
---
<flow-style YAML front-matter, default-elided, compact tuples>
---
# Title (H1 — stripped from body on write, reconstructed on read)

<markdown body>

## Keywords (trailing — also stripped on write, reconstructed on read)
keyword1, keyword2, ...
```

- **Front-matter:** YAML, flow style for short collections
- **`perms`:** compact `{r: [actor, ...], w: [actor, ...]}` actor lists
- **`versions`, `access_log`:** positional tuples (no field names) for compactness
- **Empty / default-valued fields:** elided
- **`id`, `domain`:** derived from filename, not stored in front-matter
- **Timestamps at midnight UTC:** compressed to `YYYY-MM-DD`
- **H1 title and trailing `## Keywords` section:** stripped from body on write, reconstructed on read

## Why these specific choices

Each was an experiment in Phase 1 with a measured score delta. From `git log`:

| Experiment | Change | Score delta |
|------------|--------|-------------|
| exp 12 | YAML front-matter + markdown body | +0.0335 |
| exp 13 | Flow-style YAML for short collections | +0.0029 |
| exp 14 | Derive id/domain from filename | +0.0058 |
| exp 15 | Compress midnight-UTC timestamps to YYYY-MM-DD | +0.0057 |
| exp 17 | Omit empty fields from front-matter | +0.0028 |
| exp 18 | Compact permissions as r/w actor lists | +0.0142 (crossed 0.80) |
| exp 21 | Fallback-prefix matching for long terms | +0.0080 |
| exp 23 | Graph boost from top-1 strong anchor | +0.0054 |
| exp 24 | Positional tuples for access_log/versions | +0.0045 |
| exp 25 | Elide default-valued fields | +0.0040 |
| exp 26 | Strip H1 title from body | +0.0035 |
| exp 27 | Strip keywords section from body when at end | +0.0054 |

Final score **0.8324**. Full writeup in `docs/RCOM_FORMAT.md`.

## Retrieval pipeline (paired with the format)

The format and retrieval co-evolved. The validated retrieval is:

1. **Substring match** on the query against indexed content.
2. **Stopword filter** — common words contribute nothing.
3. **4-character fallback prefix** — if a term doesn't match exactly, try its 4-char prefix (handles "authenticated" / "authentication" / "authenticator").
4. **Graph boost** — find the top-1 strong-anchor result (one with ≥2 term matches), weight its `refs_out` neighbors at 0.7x and merge into results.

This is implemented in `filesystem.py` (Phase 1) and ported into `proto/src/format.ts` + the SQLite FTS5 index (production).

## Production carry-forward

`proto/src/format.ts` (49 lines) implements the format for the TS daemon. It's a port, not a redesign. If you change the format in one, mirror in the other or you'll break round-trip parity.

## Gotchas

- **The format only "works" because of how the harness scores it.** The metric weights round-trip fidelity at 20% and token efficiency at 25%. Other contexts (e.g., archival storage where token count doesn't matter) might want different choices.
- **Reconstructing the H1 and keywords on read is lossy in one direction:** if a human user adds a *second* H1 inside the body, the format will treat the first as the title and the second as ordinary content. Document this if you expose it to end users.
- **YAML "Norway problem":** booleans like `no`, `yes`, `on`, `off` and country codes can be type-coerced. Phase 1 dodged this by avoiding bare unquoted strings for ambiguous values. Don't introduce them.
- **Don't propose JSON.** JSON-LD was tried (mentioned in `program.md` §"Things worth trying"); the YAML+markdown hybrid won. Specifically: YAML wins for human-readability of the metadata header; markdown wins for the body. JSON loses on both.
- **Don't propose embeddings.** Hard constraint from Phase 1 — retrieval is local, no external API. The graph boost is the structured-retrieval substitute.
- **Edges are NOT in this format.** In Phase 1 (`filesystem.py`), references were stored in front-matter as `refs:`. In the production prototype, edges live in their own SQLite table. The format on disk doesn't carry them — the path of truth is the DB.
