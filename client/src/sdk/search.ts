// Search resource — FTS5 keyword search across artifacts.

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type { SearchResponse } from "./types.js";

export interface SearchInput {
  q: string;
  limit?: number;
  dept?: string;
  folder?: string;
  doc_kind?: string;
  workspaceId?: string;
}

export function makeSearch(request: CVRequest) {
  return {
    /** Keyword search; ANDs all terms, weights name 4× / headline 3× / first_paragraph 2× / content 1×. */
    async query(input: string | SearchInput): Promise<SearchResponse> {
      const params = typeof input === "string" ? { q: input } : input;
      const { workspaceId, ...query } = params;
      return request<SearchResponse>({
        method: "GET",
        path: "/search",
        query,
        workspaceId,
        responseSchema: s.SearchResponseSchema,
      });
    },
  };
}

export type SearchResource = ReturnType<typeof makeSearch>;
