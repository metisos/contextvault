// Chat resource — conversational turn against the workspace's MetisOS
// agent (Claude Haiku 4.5 with prompt caching on the workspace context).

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type { ChatMessage, ChatResponse } from "./types.js";

export function makeChat(request: CVRequest) {
  return {
    /** Send a turn; receive a reply + the writes the agent performed +
     *  token usage. The agent uses tool calls to read/write the vault,
     *  so writes happen as a side effect — they show up here in `writes`. */
    async send(messages: ChatMessage[], opts?: { workspaceId?: string }): Promise<ChatResponse> {
      return request<ChatResponse>({
        method: "POST",
        path: "/chat",
        body: { messages },
        workspaceId: opts?.workspaceId,
        responseSchema: s.ChatResponseSchema,
      });
    },
  };
}

export type ChatResource = ReturnType<typeof makeChat>;
