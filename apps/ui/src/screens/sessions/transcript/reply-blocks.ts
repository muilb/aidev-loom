// Chỗ gắn cho màn bên ngoài đọc khối app hiểu được trong câu trả lời của agent (thẻ nháp F17 R43, gợi ý sprint F17 R49). Hội thoại không biết gì về
// các màn đó: mỗi loại khối là một bộ đọc, đưa vào qua `ReplyReadersContext`. Không có bộ đọc nào thì khối chỉ là chữ.
import { type AttachedKind, splitDraftMessage, type TranscriptEntry } from '@aidev/contracts';
import { createContext, type ReactNode } from 'react';
import type { TranscriptRow } from './model.ts';

/** Phần hiện ngay sau mục chữ `after`. */
export interface ReplyBlock {
  after: string;
  view: ReactNode;
  /** Khối đã hiện trọn ở `view` nên bỏ khỏi chữ; vắng thì giữ nguyên chữ để người dùng đối chiếu. */
  hideFence?: boolean;
}

export interface ReplyReader {
  /** Tên khối mã mà bộ này đọc, ví dụ `aidev-cards`. */
  fence: string;
  /** Hiện thay cho khối khi agent đang viết dở. */
  writing: ReactNode;
  /** Câu trả lời sau tin này có phải để bộ này đọc không. `before`: câu trả lời trước tin này có phải không. */
  asked(message: string, before: boolean): boolean;
  /** `replies`: các mục chữ của từng câu trả lời bộ này được đọc, theo thứ tự. */
  read(replies: readonly TranscriptEntry[][]): ReplyBlock[];
}

/** Giữ danh sách này ổn định giữa các lần vẽ: danh sách mới thì cả hội thoại đọc lại. */
export const ReplyReadersContext = createContext<readonly ReplyReader[]>([]);

export const replyText = (e: TranscriptEntry): string => (e.item.type === 'text' ? e.item.text : '');

/** Đọc sau tin có phần kèm loại `kind`, kể cả các tin người dùng nhắn tiếp bằng nút "Gửi", tới khi có tin kèm loại khác. */
export const askedWith = (kind: AttachedKind): ReplyReader['asked'] =>
  (message, before) => (splitDraftMessage(message)?.kind ?? (before ? kind : null)) === kind;

type Read = { state: string };
/** Một khối đọc được, và câu trả lời chứa nó. */
export interface FoundBlock<R extends Read> {
  after: string;
  stepRunId: string;
  turn: number;
  read: Exclude<R, { state: 'none' }>;
  /** Khối cuối cùng của chat; các khối trước chỉ để xem. */
  latest: boolean;
}

/** Đọc cả câu trả lời một lần bằng `read`, vì từ hai khối trở lên là sai khuôn dù nằm ở hai mục. Khối gắn vào mục cuối cùng có nó. */
export const findBlocks =
  <R extends Read>(read: (reply: string) => R) =>
  (replies: readonly TranscriptEntry[][]): FoundBlock<R>[] => {
    const has = (r: R): r is Exclude<R, { state: 'none' }> => r.state !== 'none';
    const found = replies.flatMap((reply) => {
      const whole = read(reply.map(replyText).join('\n\n'));
      const at = reply.findLast((e) => has(read(replyText(e))));
      return has(whole) && at ? [{ after: at.id, stepRunId: at.stepRunId, turn: at.turn, read: whole }] : [];
    });
    return found.map((f, i) => ({ ...f, latest: i === found.length - 1 }));
  };

interface BlockReaderParts<R extends Read> extends Pick<ReplyReader, 'fence' | 'writing'> {
  /** Loại phần kèm mở đầu cho khối này. */
  kind: AttachedKind;
  find(replies: readonly TranscriptEntry[][]): FoundBlock<R>[];
  view(found: FoundBlock<R>): ReactNode;
}

/** Bộ đọc của một loại khối. Khối `ready` đã hiện trọn ở `view` nên bỏ khỏi chữ; khối hỏng thì giữ chữ. */
export const blockReader = <R extends Read>({ fence, writing, kind, find, view }: BlockReaderParts<R>): ReplyReader => ({
  fence,
  writing,
  asked: askedWith(kind),
  read: (replies) => find(replies).map((f) => ({ after: f.after, view: view(f), hideFence: f.read.state === 'ready' })),
});

/** Lượt chạy lại sau khi app tắt giữa chừng vẫn thuộc tin trước đó. */
function repliesFor({ asked }: ReplyReader, entries: readonly TranscriptEntry[]): { replies: TranscriptEntry[][]; pending: boolean } {
  const turns = new Map<string, TranscriptEntry[]>();
  let mine = false;
  for (const e of entries) {
    if (e.item.type === 'user') mine = asked(e.item.text, mine);
    else if (e.item.type === 'text' && mine) {
      const key = `${e.stepRunId} ${e.turn}`;
      turns.set(key, [...(turns.get(key) ?? []), e]);
    }
  }
  return { replies: [...turns.values()], pending: mine };
}

/** Khối mà câu trả lời đang viết có thể chứa; `undefined` = mọi khối chỉ là chữ. */
export const writingBlock = (entries: readonly TranscriptEntry[], readers: readonly ReplyReader[]): Pick<ReplyReader, 'fence' | 'writing'> | undefined =>
  readers.find((r) => repliesFor(r, entries).pending);

/** Chèn phần hiển thị của từng khối ngay sau câu có khối. */
export function withReplyBlocks(rows: readonly TranscriptRow[], entries: readonly TranscriptEntry[], readers: readonly ReplyReader[]): TranscriptRow[] {
  const after = new Map<string, (ReplyBlock & { fence: string })[]>();
  for (const reader of readers) {
    for (const b of reader.read(repliesFor(reader, entries).replies)) after.set(b.after, [...(after.get(b.after) ?? []), { ...b, fence: reader.fence }]);
  }
  return rows.flatMap((r): TranscriptRow[] => {
    const blocks = r.kind === 'text' ? after.get(r.key) : undefined;
    if (r.kind !== 'text' || !blocks) return [r];
    const hidden = blocks.flatMap((b) => (b.hideFence ? [b.fence] : [])).join(' ');
    return [hidden === '' ? r : { ...r, hideFences: hidden }, ...blocks.map((b) => ({ kind: 'block' as const, key: `${r.key}:${b.fence}`, view: b.view }))];
  });
}
