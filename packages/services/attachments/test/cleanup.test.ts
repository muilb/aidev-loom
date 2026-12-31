// Dọn đính kèm đã gửi (F18 R19; AC-18-15 phần file; T-18-12).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { kernelEnv } from '@aidev/kernel/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentCleanup, createDrafts, createSentStore } from '../src/index.ts';
import { png } from './helpers.ts';

const id = (n: number) => `01JF${String(n).padStart(22, '0')}`;
const [S1, S2] = [id(9001), id(9002)];
const SQL = /sql: \/\* sql \*\/ `([\s\S]*)`/.exec(fs.readFileSync(new URL('../../../adapters/store/src/migrations/015_session_inputs.ts', import.meta.url), 'utf8'))?.[1] ?? '';

let home = '';
let env: ReturnType<typeof kernelEnv>;
let errors: unknown[] = [];
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev dọn đính kèm-'));
  env = kernelEnv();
  env.db.exec(SQL.replace(' REFERENCES sessions(id)', ''));
  errors = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  env.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const inputs = (session: string) => path.join(home, 'sessions', session, 'inputs');
const files = (session: string) => (fs.existsSync(inputs(session)) ? fs.readdirSync(inputs(session)).sort() : []);
function open() {
  let n = 0;
  const drafts = createDrafts({ dir: path.join(home, 'tmp', 'attachments'), newId: () => id(++n), onError: (e) => { throw e; } });
  const store = createSentStore({ db: env.db, now: () => 7, home, drafts });
  /** Mỗi số là một ảnh rộng chừng đó; trùng số = trùng nội dung. */
  const send = (sessionId: string, widths: number[], messageNo: number | null = null) =>
    store.send(widths.map((w) => drafts.add({ name: `${w}.png`, data: png(w, 1) }).id), { sessionId, messageNo }, (insert) => env.db.tx(insert));
  return { store, send, cleanup: attachmentCleanup({ db: env.db, home, onError: (e) => errors.push(e) }) };
}

describe('dọn theo session', () => {
  it('tổng cỡ tính mỗi file một lần; dọn xong thì file mất, dòng còn tên và cỡ; session khác còn nguyên', () => {
    const t = open();
    t.send(S1, [1, 2]);
    t.send(S1, [2], 1); // cùng nội dung với yêu cầu: chung một file
    t.send(S2, [2]);
    expect(t.cleanup.kept()).toEqual([{ sessionId: S1, bytes: 80 }, { sessionId: S2, bytes: 40 }]);
    t.cleanup.clean(S1);
    expect([files(S1), files(S2).length]).toEqual([[], 1]);
    expect(t.store.list(S1).map((a) => [a.attachment.name, a.attachment.bytes, a.state, t.store.read(a)])).toEqual([['1.png', 40, 'cleaned', null], ['2.png', 40, 'cleaned', null], ['2.png', 40, 'cleaned', null]]);
    expect(t.cleanup.kept()).toEqual([{ sessionId: S2, bytes: 40 }]);
  });

  it('không xoá được file → ném lỗi, dòng vẫn còn trong danh sách dọn; lần sau dọn tiếp được', () => {
    const t = open();
    t.send(S1, [1]);
    const rm = vi.spyOn(fs, 'rmSync').mockImplementationOnce(() => { throw new Error('EBUSY'); });
    expect(() => t.cleanup.clean(S1)).toThrow('EBUSY');
    rm.mockRestore();
    expect(t.cleanup.kept()).toHaveLength(1);
    t.cleanup.clean(S1);
    expect(t.cleanup.kept()).toEqual([]);
    expect(() => t.cleanup.clean(S1)).not.toThrow(); // không còn thư mục
  });

  it('`inputs` là liên kết trỏ đi chỗ khác → không đi theo, không xoá gì ở đó', async () => {
    const t = open();
    t.send(S1, [1]);
    const away = path.join(home, 'noi-khac');
    fs.renameSync(inputs(S1), away);
    fs.symlinkSync(away, inputs(S1), 'junction');
    env.db.prepare("UPDATE session_inputs SET hash = 'x'").run(); // với bước quét, file ở đó thành mồ côi
    expect(() => t.cleanup.clean(S1)).toThrow(/liên kết/);
    await t.cleanup.sweep(() => false);
    expect([fs.readdirSync(away).length, t.cleanup.kept().length, errors.length]).toEqual([1, 1, 1]);
  });
});

describe('quét file mồ côi', () => {
  it('xoá file không có dòng nào và file tạm; giữ file đang dùng, file tên lạ, và thư mục khác của session', async () => {
    const t = open();
    t.send(S1, [1]);
    const used = files(S1);
    const [orphan, partial] = ['a'.repeat(64), `${used[0] ?? ''}.tmp`];
    for (const f of [orphan, partial, 'ghi-chu.txt']) fs.writeFileSync(path.join(inputs(S1), f), 'x');
    fs.mkdirSync(inputs(S2), { recursive: true });
    fs.writeFileSync(path.join(inputs(S2), orphan), 'x');
    const other = path.join(home, 'sessions', S2, 'transcript', orphan);
    fs.mkdirSync(path.dirname(other));
    fs.writeFileSync(other, 'x');
    await t.cleanup.sweep(() => false);
    expect([files(S1), files(S2), fs.existsSync(other), errors]).toEqual([[...used, 'ghi-chu.txt'].sort(), [], true, []]);
  });

  it('dòng đã ghi `cleaned` mà file còn → xoá; một session lỗi không chặn session sau; đã tắt thì thôi', async () => {
    const t = open();
    t.send(S1, [1]);
    t.send(S2, [2]);
    env.db.prepare("UPDATE session_inputs SET state = 'cleaned'").run();
    await t.cleanup.sweep(() => true);
    expect([files(S1).length, files(S2).length]).toEqual([1, 1]);
    vi.spyOn(fs, 'rmSync').mockImplementationOnce(() => { throw new Error('EBUSY'); });
    await t.cleanup.sweep(() => false);
    expect([files(S1).length, files(S2).length, errors.length]).toEqual([1, 0, 1]);
  });

  it('chưa có thư mục session nào → không làm gì', async () => {
    await open().cleanup.sweep(() => false);
    expect(errors).toEqual([]);
  });
});
