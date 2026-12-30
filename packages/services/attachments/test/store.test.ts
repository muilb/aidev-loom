// Đính kèm đã gửi (F18 R7, R17, R21; AC-18-06, AC-18-14, AC-18-16 phần engine; T-18-05).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type ApiFailure, ATTACHMENT_LIMITS } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDrafts, createSentStore } from '../src/index.ts';
import { bytes, png } from './helpers.ts';

const id = (n: number) => `01JF${String(n).padStart(22, '0')}`;
const [S1, S2] = [id(9001), id(9002)];
const SQL = /sql: \/\* sql \*\/ `([\s\S]*)`/.exec(fs.readFileSync(new URL('../../../adapters/store/src/migrations/015_session_inputs.ts', import.meta.url), 'utf8'))?.[1] ?? '';

let home = '';
let env: ReturnType<typeof kernelEnv>;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev dính kèm-'));
  env = kernelEnv();
  // Session ở đây là mã bất kỳ; khoá ngoại do test migration giữ.
  env.db.exec(SQL.replace(' REFERENCES sessions(id)', ''));
});
afterEach(() => {
  vi.restoreAllMocks();
  env.close();
  fs.rmSync(home, { recursive: true, force: true });
});

function open() {
  let n = 0;
  const drafts = createDrafts({ dir: path.join(home, 'tmp', 'attachments'), newId: () => id(++n), onError: (e) => { throw e; } });
  const store = createSentStore({ db: env.db, now: () => 7, home, drafts });
  const image = (name = 'a.png', w = 3) => drafts.add({ name, data: png(w, 2) }).id;
  const text = (chars = 5, name = 'a.txt') => drafts.add({ name, data: bytes('x'.repeat(chars)) }).id;
  const send = (ids: string[], messageNo: number | null = null, sessionId = S1) => store.send(ids, { sessionId, messageNo }, (insert) => env.db.tx(() => insert()));
  return { drafts, store, image, text, send };
}
const kept = (session = S1) => {
  const dir = path.join(home, 'sessions', session, 'inputs');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};
const draftFiles = () => fs.readdirSync(path.join(home, 'tmp', 'attachments'));
const refused = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    const { code, reason, details } = (err as ApiFailure).error;
    return { code, reason, ...(details ? { details } : {}) };
  }
  return null;
};

describe('gửi', () => {
  it('file vào thư mục của session với tên là mã băm; đọc lại đúng mô tả, thứ tự, nội dung; bản nháp mất', () => {
    const t = open();
    const [b, a] = [t.text(9, 'khách A.txt'), t.image('ảnh lỗi.png')];
    const before = [b, a].map((x) => t.drafts.get(x)?.attachment);
    t.send([b, a]);
    const list = t.store.list(S1);
    expect(list.map((x) => x.attachment)).toEqual(before);
    expect(list.map((x) => [x.messageNo, x.state])).toEqual([[null, 'kept'], [null, 'kept']]);
    expect(kept().sort()).toEqual(list.map((x) => x.hash).sort());
    expect(new TextDecoder().decode(t.store.read(list[0] as never) ?? undefined)).toBe('x'.repeat(9));
    expect([t.drafts.get(a), t.drafts.get(b), draftFiles()]).toEqual([undefined, undefined, []]);
    // Mã đã gửi thì không gửi lại được.
    expect(refused(() => t.send([a], 1))).toMatchObject({ code: 'validation_failed', reason: 'unknown_attachment' });
  });

  it('hai bản nháp cùng nội dung → một file, hai dòng; yêu cầu đứng trước các tin', () => {
    const t = open();
    t.send([t.image('tin 2.png')], 2);
    t.send([t.image('1.png'), t.image('2.png')], 1);
    t.send([t.image('yêu cầu.png')]);
    expect(t.store.list(S1).map((x) => x.attachment.name)).toEqual(['yêu cầu.png', '1.png', '2.png', 'tin 2.png']);
    expect(kept()).toHaveLength(1);
  });

  it('phần ghi của lõi lỗi, hay quên chèn → không còn dòng hay file mới nào; bản nháp gửi lại được; file của tin trước còn nguyên', () => {
    const t = open();
    t.send([t.image('cũ.png')], 1);
    const [same, fresh] = [t.image('trùng.png'), t.image('mới.png', 9)];
    expect(() => t.store.send([same, fresh], { sessionId: S1, messageNo: 2 }, (insert) => env.db.tx(() => {
      insert();
      throw new Error('state');
    }))).toThrow('state');
    expect(() => t.store.send([same, fresh], { sessionId: S1, messageNo: 2 }, () => undefined)).toThrow(/insert/);
    expect([t.store.list(S1).length, kept().length, draftFiles().length]).toEqual([1, 1, 2]);
    t.send([same, fresh], 2);
    expect([t.store.list(S1).length, kept().length]).toEqual([3, 2]);
  });

  it('đĩa lỗi giữa chừng → không để lại file dở, không ghi dòng nào', () => {
    const t = open();
    const ids = [t.image('1.png'), t.image('2.png', 9)];
    const rename = fs.renameSync;
    let calls = 0;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (++calls === 2) throw new Error('ENOSPC');
      rename(from, to);
    });
    expect(() => t.send(ids)).toThrow('ENOSPC');
    expect([kept(), t.store.list(S1), draftFiles().length]).toEqual([[], [], 2]);
  });
});

describe('chỗ cất file', () => {
  it('còn file tạm của lần app tắt giữa chừng, kể cả là liên kết → gỡ rồi ghi mới, không ghi qua liên kết', () => {
    const t = open();
    const draft = t.image();
    const dir = path.join(home, 'sessions', S1, 'inputs');
    const partial = path.join(dir, `${t.drafts.get(draft)?.hash ?? ''}.tmp`);
    const outside = path.join(home, 'nơi khác');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'giữ'), 'x');
    fs.mkdirSync(dir, { recursive: true });
    fs.symlinkSync(outside, partial, 'junction');
    t.send([draft], 1);
    expect([kept().length, fs.readdirSync(outside)]).toEqual([1, ['giữ']]);
    const next = t.image('b.png', 9);
    fs.writeFileSync(path.join(dir, `${t.drafts.get(next)?.hash ?? ''}.tmp`), 'dở');
    t.send([next], 2);
    expect(t.store.list(S1).every((s) => t.store.read(s) !== null)).toBe(true);
    expect(kept()).toHaveLength(2);
  });

  it.each(['inputs', ''])('thư mục của session là liên kết (%s) → không ghi gì ra ngoài, bản nháp còn nguyên', (part) => {
    const t = open();
    const outside = path.join(home, 'nơi khác');
    fs.mkdirSync(path.join(outside, 'inputs'), { recursive: true });
    fs.mkdirSync(path.join(home, 'sessions', part && S1), { recursive: true });
    fs.symlinkSync(part ? path.join(outside, 'inputs') : outside, path.join(home, 'sessions', S1, part), 'junction');
    const draft = t.image();
    expect(() => t.send([draft])).toThrow(/không phải thư mục thật/);
    expect([fs.readdirSync(path.join(outside, 'inputs')), t.store.list(S1), t.drafts.get(draft)?.attachment.id]).toEqual([[], [], draft]);
  });
});

describe('trần số bản nháp', () => {
  it('đủ trần → từ chối, không bỏ bản nào; bỏ một bản thì thêm được; chép giữa chừng hết chỗ → không để lại bản chép dở', () => {
    const t = open();
    t.send([t.image('1.png'), t.image('2.png', 9)]);
    const sent = t.store.list(S1).map((s) => s.attachment.id);
    const ids = Array.from({ length: ATTACHMENT_LIMITS.drafts - 1 }, (_, i) => t.text(1, `${i}.txt`));
    expect(refused(() => t.store.copy(sent))).toEqual({ code: 'validation_failed', reason: 'too_many_drafts', details: { limit: ATTACHMENT_LIMITS.drafts } });
    expect(draftFiles()).toHaveLength(ids.length);
    ids.push(t.image());
    expect(refused(() => t.image())).toMatchObject({ reason: 'too_many_drafts' });
    expect(ids.every((x) => t.drafts.get(x))).toBe(true);
    t.drafts.remove(ids[0] ?? '');
    t.image();
  });
});

describe('AC-18-06: trần của một tin, một yêu cầu, một session', () => {
  it('ảnh thứ 6 của một tin, ảnh thứ 21 của session → nói đúng trần nào, không gửi gì', () => {
    const t = open();
    const images = (n: number) => Array.from({ length: n }, (_, i) => t.image(`${i}.png`));
    expect(refused(() => t.send(images(6), 1))).toEqual({ code: 'validation_failed', reason: 'too_many_images', details: { limit: 5, actual: 6 } });
    for (const no of [1, 2, 3, 4]) t.send(images(5), no);
    expect(refused(() => t.send(images(1), 5))).toEqual({ code: 'validation_failed', reason: 'too_many_session_images', details: { limit: 20, actual: 21 } });
    expect(t.store.list(S1)).toHaveLength(20);
    // Trần tính theo từng session, và không chặn tin chỉ có file chữ.
    t.send(images(1), 1, S2);
    t.send([t.text()], 5);
  });

  it('chữ: chat và yêu cầu có trần khác nhau', () => {
    const t = open();
    const long = t.text(ATTACHMENT_LIMITS.messageChars + 1);
    expect(refused(() => t.send([long], 1))).toMatchObject({ reason: 'too_much_text', details: { limit: ATTACHMENT_LIMITS.messageChars } });
    t.send([long]);
    expect(refused(() => t.send([t.text(ATTACHMENT_LIMITS.requestChars), t.text(1)], null, S2))).toMatchObject({ reason: 'too_much_text' });
  });
});

describe('AC-18-16: chép sang session khác', () => {
  it('chép rồi dọn session gốc → session mới vẫn xem được cả hai; mã mới, mô tả giữ nguyên kể cả số chỗ đã che', () => {
    const t = open();
    const secret = t.drafts.add({ name: 'cấu hình.txt', data: bytes(`key=${['sk', 'proj', 'E'.repeat(40)].join('-')}`), encoding: 'shift_jis' }).id;
    t.send([secret, t.image()]);
    const old = t.store.list(S1);
    const { attachments, gone } = t.store.copy(old.map((x) => x.attachment.id));
    expect([gone, attachments.map((a, i) => ({ ...a, id: old[i]?.attachment.id }))]).toEqual([[], old.map((x) => x.attachment)]);
    expect(attachments[0]).toMatchObject({ masked: 1, encoding: 'shift_jis' });
    t.send(attachments.map((a) => a.id), null, S2);
    fs.rmSync(path.join(home, 'sessions', S1), { recursive: true });
    const next = t.store.list(S2);
    expect(next.map((x) => x.hash)).toEqual(old.map((x) => x.hash));
    expect(next.every((x) => t.store.read(x) !== null)).toBe(true);
  });

  it('đã dọn, mất file, hay file bị sửa → nêu đúng tên, vẫn chép phần còn lại; mã lạ hay bản nháp → từ chối', () => {
    const t = open();
    const ids = [t.image('đã dọn.png'), t.image('mất.png', 4), t.image('bị sửa.png', 5), t.image('còn.png', 6)];
    t.send(ids);
    const [, lost, edited] = t.store.list(S1);
    env.db.prepare("UPDATE session_inputs SET state = 'cleaned' WHERE id = ?").run(ids[0] ?? '');
    const file = (hash = '') => path.join(home, 'sessions', S1, 'inputs', hash);
    fs.rmSync(file(lost?.hash));
    fs.writeFileSync(file(edited?.hash), 'khác');
    const { attachments, gone } = t.store.copy(ids);
    expect([attachments.map((a) => a.name), gone]).toEqual([['còn.png'], ['đã dọn.png', 'mất.png', 'bị sửa.png']]);
    expect(refused(() => t.store.copy([t.image()]))).toMatchObject({ reason: 'unknown_attachment' });
  });

  it('chỗ của file bị thay bằng thư mục hay liên kết → coi như không còn', () => {
    const t = open();
    t.send([t.image()]);
    const [sent] = t.store.list(S1);
    const file = path.join(home, 'sessions', S1, 'inputs', sent?.hash ?? '');
    const outside = path.join(home, 'ngoài');
    fs.renameSync(file, outside);
    fs.mkdirSync(file);
    expect(t.store.read(sent as never)).toBeNull();
    fs.rmdirSync(file);
    try {
      fs.symlinkSync(outside, file); // Windows cần quyền riêng để tạo liên kết file
    } catch {
      return;
    }
    expect(t.store.read(sent as never)).toBeNull();
  });
});

describe('đưa cho lượt gửi (R15)', () => {
  const at = { sessionId: S1, messageNo: null };
  it('chữ đã giải mã, ảnh là đường dẫn tới đúng file đã cất; chỉ của chỗ được hỏi', () => {
    const t = open();
    t.send([t.drafts.add({ name: 'lỗi.txt', data: bytes('dòng 1') }).id, t.image()]);
    t.send([t.image('tin.png', 8)], 1);
    const image = t.store.list(S1)[1];
    expect(t.store.files(at)).toEqual([
      { kind: 'text', name: 'lỗi.txt', text: 'dòng 1' },
      { kind: 'image', image: { kind: 'image', path: path.join(home, 'sessions', S1, 'inputs', image?.hash ?? ''), mediaType: 'image/png' } },
    ]);
    expect([t.store.files({ sessionId: S1, messageNo: 1 }).length, t.store.files({ sessionId: S1, messageNo: 2 })]).toEqual([1, []]);
  });

  it.each([
    ['đã dọn', () => env.db.exec("UPDATE session_inputs SET state = 'cleaned'")],
    ['quá trần', (file: string) => fs.truncateSync(file, ATTACHMENT_LIMITS.imageBytes + 1)],
    ['nội dung khác', (file: string) => fs.writeFileSync(file, 'khác')],
    ['mã băm lạ trỏ ra ngoài', () => env.db.exec("UPDATE session_inputs SET hash = '../../../x'")],
    // Nối thư mục (junction) không cần quyền riêng trên Windows.
    ['thư mục là liên kết trỏ đi nơi khác', (file: string) => {
      const dir = path.dirname(file);
      fs.renameSync(dir, path.join(home, 'nơi khác'));
      fs.symlinkSync(path.join(home, 'nơi khác'), dir, 'junction');
    }],
  ])('%s → ném, không gửi thiếu; câu lỗi không có tên file hay đường dẫn', (_, spoil) => {
    const t = open();
    t.send([t.text(3), t.image('bí mật.png')]);
    spoil(path.join(home, 'sessions', S1, 'inputs', t.store.list(S1)[1]?.hash ?? ''));
    expect(() => t.store.files(at)).toThrow(/^đính kèm thứ [12] không còn hoặc đã bị sửa$/);
  });
});
