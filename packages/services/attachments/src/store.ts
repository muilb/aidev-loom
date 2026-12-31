// Đính kèm đã gửi (F18 R17, R21; bảng `session_inputs`). File ở `<AIDEV_HOME>/sessions/<id>/inputs/`, tên là mã băm; tên gốc chỉ có trong DB.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type Attachment, type AttachmentRef, ATTACHMENT_LIMITS, attachmentLimitProblem, type Id } from '@aidev/contracts';
import type { AttachmentFile, AttachmentPlace, KernelServices } from '@aidev/kernel';
import type { Draft, Drafts } from './drafts.ts';
import { refuse } from './intake.ts';

export interface SentAttachment {
  attachment: Attachment;
  sessionId: Id;
  /** `null` = theo yêu cầu của session; từ 1 = theo tin thứ mấy của chat (§4.3). */
  messageNo: number | null;
  hash: string;
  state: AttachmentRef['state'];
}

export interface SentStore {
  /**
   * Gắn các bản nháp vào yêu cầu hoặc tin, theo thứ tự của `ids`. `write` ghi session hay tin **trong transaction của lõi** và gọi `insert`
   * ở đó, sau khi có dòng session. Bất kỳ bước nào lỗi thì không còn file nào vừa chép và bản nháp vẫn dùng được (R4). Xong thì bản nháp mất.
   */
  send<T>(ids: readonly Id[], to: Pick<SentAttachment, 'sessionId' | 'messageNo'>, write: (insert: () => void) => T): T;
  get(id: Id): SentAttachment | undefined;
  /** Mọi đính kèm của session: yêu cầu trước, rồi từng tin; mỗi phần theo thứ tự hiển thị. */
  list(sessionId: Id): SentAttachment[];
  /** Nội dung đang giữ. `null` = đã dọn, hoặc file trên đĩa mất hay không còn đúng bản đã gửi. */
  read(sent: SentAttachment): Uint8Array | null;
  /** File để gửi cho AI (R15). Một file không còn → ném. */
  files(at: AttachmentPlace): AttachmentFile[];
  /** Chép thành bản nháp mới (R21). `gone`: tên các file không còn. */
  copy(ids: readonly Id[]): { attachments: Attachment[]; gone: string[] };
}

interface Row {
  id: string; sessionId: string; messageNo: number | null; kind: string; name: string; mediaType: string; bytes: number;
  chars: number | null; width: number | null; height: number | null; encoding: string | null; masked: number | null; hash: string; state: AttachmentRef['state'];
}
const SELECT = `SELECT id, session_id AS sessionId, message_no AS messageNo, kind, name, media_type AS mediaType, bytes, chars, width, height, encoding, masked,
  hash, state FROM session_inputs`;

function sentOf({ sessionId, messageNo, hash, state, chars, width, height, encoding, masked, ...common }: Row): SentAttachment {
  // CHECK của bảng giữ đủ cột cho từng loại.
  const attachment = (common.kind === 'image' ? { ...common, width, height } : { ...common, chars, encoding, masked }) as Attachment;
  return { attachment, sessionId, messageNo, hash, state };
}

const hashOf = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** Trần cỡ của bản đang giữ; file chữ đổi sang UTF-8 thì dài nhất gấp ba. */
const KEPT_MAX = Math.max(ATTACHMENT_LIMITS.imageBytes, ATTACHMENT_LIMITS.requestChars * 3);

/** `target` nằm đúng chỗ của nó dưới `home`: không thư mục nào ở giữa là liên kết trỏ đi nơi khác. */
function inPlace(home: string, target: string): boolean {
  try {
    return path.relative(home, target) === path.relative(fs.realpathSync.native(home), fs.realpathSync.native(target));
  } catch {
    return false;
  }
}

/** File thường, không phải liên kết, không quá cỡ, và đúng nội dung có mã `hash`. */
function readKept(file: string, hash: string): Uint8Array | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > KEPT_MAX) return null;
    const data = new Uint8Array(fs.readFileSync(file));
    return hashOf(data) === hash ? data : null;
  } catch {
    return null;
  }
}

export interface SentStoreDeps extends Pick<KernelServices, 'db' | 'now'> {
  /** `<AIDEV_HOME>`. */
  home: string;
  drafts: Drafts;
}

/** Chép qua tên tạm rồi đổi tên: app tắt giữa chừng thì không có file dở mang tên thật. Trả `false` khi file đúng nội dung đã có sẵn. */
function place(home: string, draft: Draft, target: string): boolean {
  if (readKept(target, draft.hash)) return false;
  const data = readKept(draft.file, draft.hash) ?? refuse('unknown_attachment');
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  if (!inPlace(home, dir)) throw new Error('attachments: thư mục `inputs` không phải thư mục thật của session');
  const partial = `${target}.tmp`;
  // Bản dở của lần app tắt giữa chừng. Gỡ cả khi nó là liên kết: chỉ gỡ liên kết, không chạm nơi nó trỏ tới.
  fs.rmSync(partial, { recursive: true, force: true });
  try {
    fs.writeFileSync(partial, data, { flag: 'wx' });
    fs.renameSync(partial, target);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    throw err;
  }
  return true;
}

function insert({ db, now }: SentStoreDeps, found: readonly Draft[], { sessionId, messageNo }: Pick<SentAttachment, 'sessionId' | 'messageNo'>): void {
  const add = db.prepare(`INSERT INTO session_inputs (id, session_id, message_no, position, kind, name, media_type, bytes, chars, width, height, encoding, masked, hash, state, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'kept', ?)`);
  found.forEach(({ attachment: a, hash }, position) => {
    const [chars, encoding, masked] = a.kind === 'text' ? [a.chars, a.encoding, a.masked] : [null, null, null];
    const [width, height] = a.kind === 'image' ? [a.width, a.height] : [null, null];
    add.run(a.id, sessionId, messageNo, position, a.kind, a.name, a.mediaType, a.bytes, chars, width, height, encoding, masked, hash, now());
  });
}

export function createSentStore(deps: SentStoreDeps): SentStore {
  const { db, home, drafts } = deps;
  const fileOf = (sessionId: Id, hash: string): string => path.join(home, 'sessions', sessionId, 'inputs', hash);
  const get = (id: Id): SentAttachment | undefined => {
    const row = db.prepare(`${SELECT} WHERE id = ?`).get<Row>(id);
    return row && sentOf(row);
  };
  const imagesIn = (sessionId: Id): number =>
    db.prepare("SELECT COUNT(*) AS n FROM session_inputs WHERE session_id = ? AND kind = 'image'").get<{ n: number }>(sessionId)?.n ?? 0;

  function check(ids: readonly Id[], { sessionId, messageNo }: Pick<SentAttachment, 'sessionId' | 'messageNo'>): Draft[] {
    const found = ids.map((id) => drafts.get(id) ?? refuse('unknown_attachment'));
    const over = attachmentLimitProblem(found.map((d) => d.attachment), messageNo === null ? 'request' : 'message', imagesIn(sessionId));
    if (over) refuse(over.reason, { limit: over.limit, actual: over.actual });
    return found;
  }

  const read = ({ sessionId, hash, state }: SentAttachment): Uint8Array | null => {
    const file = fileOf(sessionId, hash);
    return state === 'cleaned' || !inPlace(home, file) ? null : readKept(file, hash);
  };

  const list = (sessionId: Id): SentAttachment[] => db.prepare(`${SELECT} WHERE session_id = ? ORDER BY COALESCE(message_no, 0), position`).all<Row>(sessionId).map(sentOf);
  /** Đọc lại ngay trước khi gửi: `read` kiểm file thường, đúng thư mục, đúng cỡ, đúng nội dung. Câu lỗi không có tên file. */
  function fileToSend(sent: SentAttachment, i: number): AttachmentFile {
    const data = read(sent);
    if (!data) throw new Error(`đính kèm thứ ${i + 1} không còn hoặc đã bị sửa`);
    const { attachment: a } = sent;
    if (a.kind === 'text') return { kind: 'text', name: a.name, text: new TextDecoder().decode(data) };
    return { kind: 'image', image: { kind: 'image', path: fileOf(sent.sessionId, sent.hash), mediaType: a.mediaType } };
  }

  return {
    send(ids, to, write) {
      const found = check(ids, to);
      const placed: string[] = [];
      let inserted = false;
      try {
        for (const draft of found) {
          const target = fileOf(to.sessionId, draft.hash);
          if (place(home, draft, target)) placed.push(target);
        }
        const result = write(() => {
          insert(deps, found, to);
          inserted = true;
        });
        // Lõi quên gọi thì đính kèm mất mà không ai biết.
        if (!inserted) throw new Error('attachments: `write` chưa gọi `insert`');
        for (const id of ids) drafts.remove(id);
        return result;
      } catch (err) {
        for (const file of placed) fs.rmSync(file, { force: true });
        throw err;
      }
    },
    get,
    files: ({ sessionId, messageNo }) => list(sessionId).filter((s) => s.messageNo === messageNo).map(fileToSend),
    list,
    read,
    copy(ids) {
      const found = ids.map((id) => get(id) ?? refuse('unknown_attachment'));
      const attachments: Attachment[] = [];
      const gone: string[] = [];
      try {
        for (const sent of found) {
          const data = read(sent);
          if (data) attachments.push(drafts.keep(sent.attachment, data));
          else gone.push(sent.attachment.name);
        }
      } catch (err) {
        // Hết chỗ hay đĩa lỗi giữa chừng: người gọi không biết mã của phần đã chép nên không bỏ ra được.
        for (const a of attachments) drafts.remove(a.id);
        throw err;
      }
      return { attachments, gone };
    },
  };
}
