// Bản nháp ở thư mục tạm của app (F18 R18). Phần mô tả chỉ ở bộ nhớ: tắt app là mọi bản nháp hết hiệu lực, nên mở app thì xoá file sót lại.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type Attachment, type ATTACHMENT_FROM_PR, ATTACHMENT_LIMITS, type Id } from '@aidev/contracts';
import { accept, type Accepted, type DraftInput, refuse } from './intake.ts';

export interface Draft {
  attachment: Attachment;
  /** File đang giữ, đường dẫn tuyệt đối. */
  file: string;
  /** SHA-256 của file; cũng là tên file khi vào session (R17). */
  hash: string;
}

export interface Drafts {
  /** `origin`: file chữ app tự soạn (F10 R19), không tính vào số file của người dùng. Lệnh của cửa sổ không đặt được. */
  add(input: DraftInput, origin?: typeof ATTACHMENT_FROM_PR): Attachment;
  /** Bản nháp mới, mã mới, từ nội dung **đã qua kiểm và che** của một đính kèm đã gửi (R21). */
  keep(from: Attachment, data: Uint8Array): Attachment;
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
  /** Kiểm trước khi đọc và che nội dung. Không tự bỏ bản cũ: có thể người dùng đang soạn dở ở chỗ khác. */
  const room = (): void => {
    if (drafts.size >= ATTACHMENT_LIMITS.drafts) refuse('too_many_drafts', { limit: ATTACHMENT_LIMITS.drafts });
  };
  const hold = ({ attachment, data }: Accepted): Attachment => {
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
    add(input, origin) {
      room();
      const { attachment, data } = accept(newId(), input);
      return hold({ attachment: origin && attachment.kind === 'text' ? { ...attachment, origin } : attachment, data });
    },
    keep(from, data) {
      room();
      return hold({ attachment: { ...from, id: newId() }, data });
    },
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
