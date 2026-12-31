// Các đính kèm của một ô nhập (F18 R1, R2, R4): file đang đọc, đã nhận, không nhận được. Ô nhập chat và hộp Session mới dùng chung.
import { ATTACHMENTS_PER_INPUT, attachmentLimitProblem, type Attachment, type AttachmentLimitProblem, type AttachmentRef, type TextEncoding } from '@aidev/contracts';
import { type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import { copiedItem, newKey, readyOnes, stateOf, type AttachmentItem, type AttachmentsState } from './items.ts';
import { useReadQueue } from './useReadQueue.ts';

export interface Attachments {
  items: readonly AttachmentItem[];
  state: AttachmentsState;
  limit: AttachmentLimitProblem | null;
  /** Lần thêm gần nhất có quá nhiều file nên không nhận file nào. */
  tooMany: boolean;
  add(files: readonly (File | { file: File; folder: boolean })[]): void;
  /** Dùng lại một đính kèm đã gửi (R20): chép thành bản nháp mới. */
  copy(ref: AttachmentRef): void;
  remove(key: number): void;
  reread(key: number, encoding: TextEncoding): void;
  /** Lấy đính kèm đã nhận ra khỏi ô nhập để gửi; gửi lỗi thì `putBack`. */
  take(): Attachment[];
  putBack(attachments: readonly Attachment[]): void;
}

export interface UseAttachmentsOptions {
  /** Phần app gửi kèm, không có ô để bỏ ra, nhưng tính vào trần (F10 R19). */
  extra?: Parameters<typeof attachmentLimitProblem>[0];
  /** Số ảnh session đã gửi (trần mỗi session). */
  sessionImages?: number;
  /** Các ô có sẵn khi dựng ô nhập; ô đang đọc dở thì đọc lại từ đầu. */
  initial?: readonly AttachmentItem[];
  /** Nơi giữ các ô, thay state của ô nhập (khi đó `initial` không dùng): `putBack` tới được đó cả khi ô nhập đã gỡ. */
  state?: readonly [readonly AttachmentItem[], Dispatch<SetStateAction<readonly AttachmentItem[]>>];
}

export function useAttachments(to: 'message' | 'request', { sessionImages = 0, initial = [], extra = [], state }: UseAttachmentsOptions = {}): Attachments {
  const own = useState<readonly AttachmentItem[]>(initial);
  const [items, setItems] = state ?? own;
  const [tooMany, setTooMany] = useState(false);
  const put = (key: number, next: (i: AttachmentItem) => AttachmentItem) => setItems((all) => all.map((i) => (i.key === key ? next(i) : i)));
  const base = ({ key, name, source, encoding }: AttachmentItem) => ({ key, name, ...(source && { source }), ...(encoding && { encoding }) });
  const { read, discard, forget, forgetAll } = useReadQueue((key, result) => put(key, (i) => ({ ...base(i), ...result })));
  const start = (added: readonly AttachmentItem[]) => {
    for (const i of added) if (i.status === 'working' && i.source) read(i.key, i.source, i.encoding);
  };
  const append = (added: readonly AttachmentItem[]) => {
    setItems((all) => [...all, ...added]);
    start(added);
  };
  // Chỉ lúc dựng ô nhập: các ô thêm sau tự đọc khi thêm.
  useEffect(() => void start(items), []);

  const drop = (item: AttachmentItem | undefined) => {
    if (item?.status === 'ready') discard(item.attachment.id);
  };
  const limit = attachmentLimitProblem([...readyOnes(items), ...extra], to, sessionImages);
  return {
    items,
    limit,
    tooMany,
    state: stateOf(items, limit),
    add(files) {
      setTooMany(files.length > ATTACHMENTS_PER_INPUT);
      if (files.length > ATTACHMENTS_PER_INPUT) return;
      append(files.map((f) => (f instanceof File ? { file: f } : f)).map((source): AttachmentItem => ({ key: newKey(), name: source.file.name, source, status: 'working' })));
    },
    copy: (ref) => append([copiedItem(ref)]),
    remove(key) {
      forget(key);
      drop(items.find((i) => i.key === key));
      setItems((all) => all.filter((i) => i.key !== key));
    },
    reread(key, encoding) {
      const item = items.find((i) => i.key === key);
      if (!item?.source) return;
      drop(item);
      put(key, (i) => ({ ...base(i), encoding, status: 'working' }));
      read(key, item.source, encoding);
    },
    take() {
      forgetAll();
      setItems([]);
      return readyOnes(items);
    },
    putBack(attachments) {
      const back = attachments.map((attachment): AttachmentItem => ({ key: newKey(), name: attachment.name, status: 'ready', attachment }));
      setItems((all) => [...back, ...all]);
    },
  };
}
