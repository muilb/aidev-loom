// Bản nháp ở thư mục tạm của app (F18 R18). Phần mô tả chỉ ở bộ nhớ: tắt app là mọi bản nháp hết hiệu lực, nên mở app thì xoá file sót lại.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ApiFailure, apiError, type Attachment, type Id } from '@aidev/contracts';
import { accept, type Accepted, type DraftInput } from './intake.ts';

/** Trần số bản nháp giữ cùng lúc, cho cả app (**tạm**): đủ cho nhiều ô nhập đang soạn dở, chặn ổ đĩa đầy khi cửa sổ gửi mãi mà không bỏ. */
export const MAX_DRAFTS = 100;

export interface Draft {
  attachment: Attachment;
  /** File đang giữ, đường dẫn tuyệt đối. */
  file: string;
  /** SHA-256 của file; cũng là tên file khi vào session (R17). */
  hash: string;
}

export interface Drafts {
  add(input: DraftInput): Attachment;
  get(id: Id): Draft | undefined;
  /** Nội dung đang giữ: đúng những byte sẽ gửi. */
  read(id: Id): Uint8Array<ArrayBuffer> | undefined;
  /** Bỏ bản nháp và file của nó; không có thì thôi. */
  remove(id: Id): void;
}

export interface DraftsDeps {
  /** Thư mục chỉ dành cho bản nháp: bị xoá cả khi mở app. */
  dir: string;
  newId: () => Id;
  onError: (err: unknown) => void;
}

export function createDrafts({ dir, newId, onError }: DraftsDeps): Drafts {
  const drafts = new Map<Id, Draft>();
  const drop = (target: string, recursive = false) => {
    try {
      fs.rmSync(target, { force: true, recursive });
    } catch (err) {
      onError(err); // file đang bị giữ: lần mở app sau xoá
    }
  };
  drop(dir, true);
  const hold = ({ attachment, data }: Accepted): Attachment => {
    if (drafts.size >= MAX_DRAFTS) throw new ApiFailure(apiError('conflict', 'đang giữ quá nhiều đính kèm chưa gửi', { details: { limit: MAX_DRAFTS, actual: drafts.size + 1 } }));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, attachment.id);
    try {
      fs.writeFileSync(file, data, { flag: 'wx' });
    } catch (err) {
      drop(file); // ổ đĩa đầy giữa chừng để lại file dở
      throw err;
    }
    drafts.set(attachment.id, { attachment, file, hash: createHash('sha256').update(data).digest('hex') });
    return attachment;
  };
  return {
    add: (input) => hold(accept(newId(), input)),
    get: (id) => drafts.get(id),
    read(id) {
      const draft = drafts.get(id);
      return draft && new Uint8Array(fs.readFileSync(draft.file));
    },
    remove(id) {
      const draft = drafts.get(id);
      if (!draft) return;
      drafts.delete(id);
      drop(draft.file);
    },
  };
}
