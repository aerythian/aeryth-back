import { once } from 'node:events';
import type { Response as ExpressResponse } from 'express';

export type TokenUsage = { tokensIn: number | null; tokensOut: number | null };

export function usageFrom(value: unknown): TokenUsage {
  const usage = (value as { usage?: { prompt_tokens?: number; completion_tokens?: number } } | null)?.usage;
  const count = (n?: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 2_147_483_647 ? n : null;
  return { tokensIn: count(usage?.prompt_tokens), tokensOut: count(usage?.completion_tokens) };
}

/** Preserve upstream SSE bytes and read usage frames without buffering the answer. */
export async function pipeCompletion(
  upstream: Response,
  response: ExpressResponse,
  signal: AbortSignal,
  onUsage: (usage: TokenUsage) => void,
) {
  const reader = upstream.body!.getReader();
  const decoder = new TextDecoder();
  let current = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      if (!response.write(value)) await once(response, 'drain', { signal });

      current += decoder.decode(value, { stream: true });
      const lines = current.split('\n');
      current = lines.pop() ?? '';
      if (current.length > 1_000_000) current = '';
      for (const line of lines) {
        if (!line.startsWith('data:') || !line.includes('"usage"')) continue;
        try {
          const usage = usageFrom(JSON.parse(line.slice(5)));
          if (usage.tokensIn !== null || usage.tokensOut !== null) onUsage(usage);
        } catch {
          // Usage is optional. Malformed metrics do not interrupt the response.
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
