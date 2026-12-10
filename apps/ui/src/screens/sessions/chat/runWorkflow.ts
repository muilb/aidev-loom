// "Chạy workflow từ chat" (F04 R7): ô yêu cầu điền sẵn tin nhắn cuối của agent. Thuần.
import { MAX_REQUEST_CHARS, type TranscriptEntry } from '@aidev/contracts';

/** Câu trả lời cuối của agent = mọi đoạn text của lượt gần nhất có text (nối bằng dòng trống), ≤ MAX_REQUEST_CHARS. */
export function lastAgentMessage(entries: readonly TranscriptEntry[]): string {
  let turn: number | null = null;
  const parts: string[] = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (!e || e.item.type !== 'text') continue;
    if (turn === null) turn = e.turn;
    if (e.turn !== turn) break;
    parts.unshift(e.item.text);
  }
  return parts.join('\n\n').trim().slice(0, MAX_REQUEST_CHARS);
}
