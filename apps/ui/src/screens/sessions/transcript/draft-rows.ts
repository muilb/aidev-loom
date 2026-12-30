// Khối thẻ nháp trong hội thoại (F04 R11, F17 R43; T-17-87): chỉ đọc ở câu trả lời của lượt "Soạn thẻ". Thuần, không React.
import { readDraftBlock, splitDraftMessage, type DraftBlockRead, type TranscriptEntry } from '@aidev/contracts';
import type { CardsRow, TranscriptRow } from './model.ts';

type Found = Exclude<DraftBlockRead, { state: 'none' }>;

/** Câu trả lời đang chờ là của lượt "Soạn thẻ" (AC-04-17: tin thường thì mọi khối chỉ là chữ). */
export function isDrafting(entries: readonly TranscriptEntry[]): boolean {
  const last = entries.findLast((e) => e.item.type === 'user')?.item;
  return last?.type === 'user' && splitDraftMessage(last.text) !== null;
}

/** Các mục chữ của từng lượt "Soạn thẻ". Lượt chạy lại sau khi app tắt giữa chừng vẫn thuộc tin trước đó. */
function draftReplies(entries: readonly TranscriptEntry[]): TranscriptEntry[][] {
  const turns = new Map<string, TranscriptEntry[]>();
  let drafting = false;
  for (const e of entries) {
    if (e.item.type === 'user') drafting = splitDraftMessage(e.item.text) !== null;
    else if (e.item.type === 'text' && drafting) {
      const key = `${e.stepRunId} ${e.turn}`;
      turns.set(key, [...(turns.get(key) ?? []), e]);
    }
  }
  return [...turns.values()];
}

const textOf = (e: TranscriptEntry): string => (e.item.type === 'text' ? e.item.text : '');

/** Chèn dòng khối thẻ ngay sau câu có khối. Đọc cả câu trả lời một lần, vì từ hai khối trở lên là sai khuôn dù nằm ở hai mục. */
export function withDraftRows(rows: readonly TranscriptRow[], entries: readonly TranscriptEntry[]): TranscriptRow[] {
  const after = new Map<string, CardsRow>();
  let latest: CardsRow | undefined;
  for (const reply of draftReplies(entries)) {
    const read = readDraftBlock(reply.map(textOf).join('\n\n'));
    const at = reply.findLast((e) => readDraftBlock(textOf(e)).state !== 'none');
    if (read.state === 'none' || !at) continue;
    latest = { kind: 'cards', key: `${at.id}:cards`, stepRunId: at.stepRunId, turn: at.turn, read: read satisfies Found, latest: false };
    after.set(at.id, latest);
  }
  if (latest) latest.latest = true;
  return after.size === 0
    ? [...rows]
    : rows.flatMap((r): TranscriptRow[] => {
        const cards = after.get(r.key);
        if (!cards || r.kind !== 'text') return [r];
        // Khối đọc được thì hiện gọn; khối sai thì giữ nguyên chữ để người dùng đối chiếu.
        return [cards.read.state === 'ready' ? { ...r, cards: true } : r, cards];
      });
}
