// ============================================================
// AI Gateway — OpenAI SSE 格式化输出
// ============================================================

import type { ChatDelta } from "./types";

let chunkCounter = 0;

/** 生成唯一的 chat completion ID */
export function generateChatId(): string {
  chunkCounter += 1;
  return `chatcmpl-${Date.now().toString(36)}-${chunkCounter.toString(36)}`;
}

/** 将 ChatDelta 格式化为 OpenAI SSE chunk */
export function formatSSEChunk(
  id: string,
  model: string,
  delta: ChatDelta
): string {
  const chunk = {
    id,
    object: "chat.completion.chunk" as const,
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta: {
          ...(delta.role ? { role: delta.role } : {}),
          ...(delta.content !== undefined ? { content: delta.content } : {}),
          ...(delta.reasoning_content !== undefined
            ? { reasoning_content: delta.reasoning_content }
            : {}),
        },
        finish_reason: delta.finish_reason ?? null,
      },
    ],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

/** SSE 流结束标记 */
export function formatSSEDone(): string {
  return "data: [DONE]\n\n";
}

/** SSE 流内错误事件 */
export function formatSSEError(
  id: string,
  model: string,
  message: string
): string {
  const chunk = {
    id,
    object: "chat.completion.chunk" as const,
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta: { content: `\n\n[Error] ${message}` },
        finish_reason: "stop" as const,
      },
    ],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}
