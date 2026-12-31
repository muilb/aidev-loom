// Các đính kèm của một ô nhập (F18 R1, R2, R4): file đang đọc, đã nhận, không nhận được. Ô nhập chat và hộp Session mới dùng chung.
import { ATTACHMENTS_PER_INPUT, attachmentLimitProblem, type Attachment, type AttachmentLimitProblem, type Id, type TextEncoding } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { AttachmentProblem, problemReason, type AttachmentProblemReason } from './problem.ts';
import { sendDraft } from './send.ts';

interface Item {
  key: number;
  name: string;
  /** File gốc, để đọc lại bằng bảng mã khác. Vắng ở đính kèm chép từ chỗ khác. */
  file?: File;
}
export type AttachmentItem = Item & ({ status: 'working' } | { status: 'ready'; attachment: Attachment } | { status: 'failed'; reason: AttachmentProblemReason });
type ItemState = { status: 'ready'; attachment: Attachment } | { status: 'failed'; reason: AttachmentProblemReason };

/** `blocked`: có ô không nhận được hoặc vượt trần. Chưa bỏ ra thì chưa gửi, để không gửi thiếu so với những gì đang thấy. */
export type AttachmentsState = 'empty' | 'working' | 'blocked' | 'ready';

export interface Attachments {
  items: readonly AttachmentItem[];
  state: AttachmentsState;
  limit: AttachmentLimitProblem | null;
  /** Lần thêm gần nhất có quá nhiều file nên không nhận file nào. */
  tooMany: boolean;
  add(files: readonly (File | { file: File; folder: boolean })[]): void;
  remove(key: number): void;
  reread(key: number, encoding: TextEncoding): void;
  /** Lấy đính kèm đã nhận ra khỏi ô nhập để gửi; gửi lỗi thì `putBack`. */
  take(): Attachment[];
  putBack(attachments: readonly Attachment[]): void;
}

const ready = (items: readonly AttachmentItem[]) => items.flatMap((i) => (i.status === 'ready' ? [i.attachment] : []));

function stateOf(items: readonly AttachmentItem[], limit: AttachmentLimitProblem | null): AttachmentsState {
  if (items.length === 0) return 'empty';
  if (items.some((i) => i.status === 'working')) return 'working';
  return limit || items.some((i) => i.status === 'failed') ? 'blocked' : 'ready';
}

/** `sessionImages`: số ảnh session đã gửi (trần mỗi session). */
export function useAttachments(to: 'message' | 'request', sessionImages = 0): Attachments {
  const engine = useEngine();
  const [items, setItems] = useState<readonly AttachmentItem[]>([]);
  const [tooMany, setTooMany] = useState(false);
  const nextKey = useRef(0);
  /** Ô còn ở lại và lần đọc mới nhất của nó: kết quả của lần đọc cũ, hay của ô đã bỏ ra, thì bỏ. */
  const reading = useRef(new Map<number, number>());
  /** Đọc lần lượt: vẽ lại nhiều ảnh lớn cùng lúc tốn rất nhiều bộ nhớ. */
  const queue = useRef(Promise.resolve());

  const discard = (id: Id) => void engine.call('attachment.remove', { id }).catch(() => undefined);

  const read = (key: number, file: File, folder: boolean, encoding?: TextEncoding) => {
    const turn = (reading.current.get(key) ?? 0) + 1;
    reading.current.set(key, turn);
    const current = () => reading.current.get(key) === turn;
    queue.current = queue.current.then(async () => {
      if (!current()) return;
      const next = await (folder ? Promise.reject(new AttachmentProblem('folder')) : sendDraft(engine, file, encoding)).then(
        (attachment): ItemState => ({ status: 'ready', attachment }),
        (e: unknown): ItemState => ({ status: 'failed', reason: problemReason(e) }),
      );
      if (current()) setItems((all) => all.map((i) => (i.key === key ? { key, name: i.name, file, ...next } : i)));
      else if (next.status === 'ready') discard(next.attachment.id);
    });
  };

  const drop = (item: AttachmentItem | undefined) => {
    if (item?.status === 'ready') discard(item.attachment.id);
  };

  const limit = attachmentLimitProblem(ready(items), to, sessionImages);
  return {
    items,
    limit,
    tooMany,
    state: stateOf(items, limit),
    add(files) {
      setTooMany(files.length > ATTACHMENTS_PER_INPUT);
      if (files.length === 0 || files.length > ATTACHMENTS_PER_INPUT) return;
      const added = files.map((f) => ({ ...(f instanceof File ? { file: f, folder: false } : f), key: ++nextKey.current }));
      setItems((all) => [...all, ...added.map(({ key, file }): AttachmentItem => ({ key, name: file.name, file, status: 'working' }))]);
      for (const { key, file, folder } of added) read(key, file, folder);
    },
    remove(key) {
      reading.current.delete(key);
      drop(items.find((i) => i.key === key));
      setItems((all) => all.filter((i) => i.key !== key));
    },
    reread(key, encoding) {
      const item = items.find((i) => i.key === key);
      if (!item?.file) return;
      drop(item);
      setItems((all) => all.map((i) => (i.key === key ? { key, name: i.name, file: i.file, status: 'working' } : i)) as AttachmentItem[]);
      read(key, item.file, false, encoding);
    },
    take() {
      reading.current.clear();
      setItems([]);
      return ready(items);
    },
    putBack(attachments) {
      const back = attachments.map((attachment): AttachmentItem => ({ key: ++nextKey.current, name: attachment.name, status: 'ready', attachment }));
      setItems((all) => [...back, ...all]);
    },
  };
}
