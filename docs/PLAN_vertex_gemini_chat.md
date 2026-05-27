# Plan — Vertex Gemini for Context Vault Chat

**Date:** 2026-05-27  
**Goal:** Replace Context Vault's Anthropic Haiku chat backend with the same Google Vertex AI / Gemini stack used by the main MetisOS platform.

## Target

- Provider: Google Vertex AI through `@google/genai`
- Project: `metisos-prod`
- Location: `global`
- Model: `gemini-3.1-pro-preview`
- Route: daemon `POST /chat`, reached by the dashboard through `/api/cv/chat`

Defaults must be uniform with the main platform:

```env
USE_VERTEX_AI=true
GCP_PROJECT_ID=metisos-prod
GCP_LOCATION=global
GEMINI_MODEL=gemini-3.1-pro-preview
```

`GEMINI_API_KEY` may exist for local fallback, but production should use Vertex credentials for the same project as MetisOS.

## Current State

`proto/src/routes/chat.ts` is Anthropic-specific:

- imports `@anthropic-ai/sdk`
- requires `ANTHROPIC_API_KEY`
- defaults to `claude-haiku-4-5`
- sends system prompt as Anthropic text blocks with prompt caching
- loops over Anthropic `tool_use` / `tool_result` blocks

The route's storage behavior is already correct and must not change:

- actor remains `metisos`
- reads and writes continue through `req.storage`
- write tools still create normal artifacts / edges with provenance
- demo org write protections remain enforced by existing middleware

## Implementation Steps

1. Add `@google/genai` to the daemon package.
2. Replace Anthropic imports and env handling with a Vertex-first Gemini client:
   - default `USE_VERTEX_AI !== "false"`
   - default project `metisos-prod`
   - default location `global`
   - default model `gemini-3.1-pro-preview`
3. Convert tool declarations from Anthropic `input_schema` to Gemini `functionDeclarations`.
4. Convert request history from `{role:"assistant"}` to Gemini `{role:"model"}` contents.
5. Convert Gemini function calls back into the existing tool dispatcher.
6. Append Gemini `functionResponse` parts after each tool execution.
7. Return the same public `/chat` response shape, with Gemini token usage mapped into the existing fields:
   - `input_tokens` = `promptTokenCount`
   - `output_tokens` = `candidatesTokenCount`
   - cache fields = `0`
8. Update SDK tab, self-host docs, and Rosetta references from Anthropic/Claude to Vertex/Gemini.
9. Run daemon typecheck.

## Risks / Notes

- Anthropic prompt caching will be removed. Vertex cached content can be evaluated later if chat cost becomes an issue.
- Gemini 3-family tool loops are sensitive to function-call content shape. Keep model turns from `response.candidates[0].content` intact when feeding tool responses back.
- `gemini-3.1-pro-preview` uses the `global` endpoint. Do not silently switch this route to `us-central1`.
- The main platform still has multiple Gemini helpers. For this migration, Context Vault follows the user-requested uniform target: `gemini-3.1-pro-preview` on Vertex global in `metisos-prod`.

## Acceptance Checks

- `npm run typecheck` passes in `proto/`.
- `/chat` returns `model: "gemini-3.1-pro-preview"` by default.
- Missing Vertex/API credentials returns a Gemini/Vertex-specific 503/502 error, not `no_anthropic_key`.
- Chat tools still work: `read_artifact`, `search`, `create_artifact`, and `add_edge` all feed results back through Gemini function responses.
