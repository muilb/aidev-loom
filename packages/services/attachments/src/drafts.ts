// Bản nháp ở thư mục tạm của app (F18 R18). Phần mô tả chỉ ở bộ nhớ: tắt app là mọi bản nháp hết hiệu lực, nên mở app thì xoá file sót lại.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Attachment, Id } from '@aidev/contracts';
import { accept, type DraftInput } from './intake.ts';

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
  return {
    add(input) {
      const id = newId();
      const { attachment, data } = accept(id, input);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, id);
      fs.writeFileSync(file, data, { flag: 'wx' });
      drafts.set(id, { attachment, file, hash: createHash('sha256').update(data).digest('hex') });
      return attachment;
    },
    get: (id) => drafts.get(id),
    remove(id) {
      const draft = drafts.get(id);
      if (!draft) return;
      drafts.delete(id);
      drop(draft.file);
    },
  };
}
