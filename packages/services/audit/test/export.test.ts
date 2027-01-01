// T-13-06: `audit.export` (F13 R6; AC-13-03 engine, AC-13-13 phần xuất, INV-03, INV-12) — xuất JSONL theo bộ lọc, ghi
// `<path>.part` rồi đổi tên, huỷ / lỗi xoá file tạm, kèm transcript đã che secret, event `audit_exported`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { type AuditJobEvent, AuditJobEventSchema, REDACTED } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type AuditPorts, prepareExport, registerAuditHandlers, runExport } from '../src/index.ts';

const SID = '01JF0000000000000000000001';
const RUN = '01JF00000000000000000000AA';
const SECRET = 'giá-trị-bí-mật-của-provider-123456';

let env: KernelEnv | undefined;
afterEach(() => {
  env?.close();
  env = undefined;
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aidev export '));

function emitMany(e: KernelEnv, n: number, sessionId: string | null = null): void {
  e.services.events.transact((emit) => {
    for (let i = 0; i < n; i++) emit({ type: 'project_updated', actor: 'user', sessionId, payload: { projectId: 'p', changes: { i } } } as never);
  });
}

function setup(ports: AuditPorts = {}, keyring?: null) {
  env = keyring === null ? kernelEnv({ keyring: null }) : kernelEnv();
  registerAuditHandlers(env.router, ports);
  return env;
}

function insertSession(e: KernelEnv): void {
  e.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)").run();
  e.db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, 1, 'h1', 't', '{}', 'done', 0, 0)").run(SID);
}

function jobEvents(e: KernelEnv, jobId: string): AuditJobEvent[] {
  return e.published.filter((p) => p.topic === 'audit').flatMap((p) => p.events).map((x) => AuditJobEventSchema.parse(x)).filter((x) => x.jobId === jobId);
}

async function finished(e: KernelEnv, jobId: string): Promise<AuditJobEvent> {
  for (let i = 0; i < 2000; i++) {
    const last = jobEvents(e, jobId).at(-1);
    if (last && last.state !== 'running') return last;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw new Error('job chưa xong');
}

const lines = (file: string) => fs.readFileSync(file, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

describe('service-audit — audit.export (T-13-06)', () => {
  it('AC-13-03: xuất mọi event theo id tăng dần (giữ hash / mac), đổi tên từ .part, kết quả + audit_exported actor=user', async () => {
    const e = setup();
    emitMany(e, 1203);
    const file = path.join(tmp(), 'audit.jsonl');
    const { jobId } = await e.call('audit.export', { path: file });
    const last = await finished(e, jobId);
    const out = lines(file);
    expect(last).toMatchObject({ state: 'done', progress: { done: 1203, total: 1203 }, result: { path: file, count: 1203, auditRecorded: true } });
    expect(last.result && 'bytes' in last.result && last.result.bytes).toBe(fs.statSync(file).size);
    expect(fs.existsSync(`${file}.part`)).toBe(false);
    expect(out.map((l) => l['id'])).toEqual(Array.from({ length: 1203 }, (_, i) => i + 1));
    const row = e.db.prepare('SELECT hash, mac, hash_prev AS hashPrev, key_id AS keyId FROM events WHERE id = 7').get<Record<string, string>>();
    expect(out[6]).toEqual({ kind: 'event', id: 7, ts: expect.any(Number), sessionId: null, type: 'project_updated', actor: 'user', payload: { projectId: 'p', changes: { i: 6 } }, ...row });
    expect(e.events.at(-1)).toMatchObject({ type: 'audit_exported', actor: 'user', payload: { filter: {}, count: 1203, includeTranscripts: false } });
  });

  it('T-12-77: bản xuất giữ số mục chưa ghi (`omitted`); event cũ không có trường này vẫn xuất như cũ', async () => {
    const e = setup();
    const projectId = '01JF0000000000000000000002';
    const old = { projectId, added: [], changed: [], removed: [] };
    e.services.events.transact((emit) => {
      emit({ type: 'trust_required', actor: 'system', payload: old });
      emit({ type: 'trust_required', actor: 'system', payload: { ...old, omitted: 40 } });
    });
    const file = path.join(tmp(), 'a.jsonl');
    await finished(e, (await e.call('audit.export', { path: file, filter: { types: ['trust_required'] } })).jobId);
    expect(lines(file).map((l) => l['payload'])).toEqual([old, { ...old, omitted: 40 }]);
  });

  it('F13 R6: dùng auditEventQuery — bộ lọc loại + khoảng thời gian; event ghi sau khi bắt đầu không vào bản xuất', async () => {
    const e = setup();
    emitMany(e, 3);
    e.setNow(1_800_000_000_000);
    e.services.events.transact((emit) => emit({ type: 'settings_changed', actor: 'user', payload: { changes: [{ key: 'ui.locale', from: 'vi', to: 'ja' }] } } as never));
    const file = path.join(tmp(), 'a.jsonl');
    const filter = { types: ['project_updated' as const, 'settings_changed' as const], from: 1_750_000_000_000 };
    const { jobId } = await e.call('audit.export', { path: file, filter });
    emitMany(e, 5);
    expect((await finished(e, jobId)).result).toMatchObject({ count: 1 });
    expect(lines(file).map((l) => l['type'])).toEqual(['settings_changed']);
    expect(e.events.at(-1)?.payload).toEqual({ filter, count: 1, includeTranscripts: false });
  });

  it('F13 R6: path đã tồn tại / .part đã tồn tại → conflict (không đụng file); thư mục cha thiếu → invalid_input', async () => {
    const e = setup();
    const dir = tmp();
    const file = path.join(dir, 'x.jsonl');
    fs.writeFileSync(file, 'cũ');
    expect(await e.callError('audit.export', { path: file })).toMatchObject({ code: 'conflict', reason: 'path_exists' });
    expect(fs.readFileSync(file, 'utf8')).toBe('cũ');
    const other = path.join(dir, 'y.jsonl');
    fs.writeFileSync(`${other}.part`, 'của người khác');
    expect(await e.callError('audit.export', { path: other })).toMatchObject({ code: 'conflict', reason: 'path_exists' });
    expect(fs.readFileSync(`${other}.part`, 'utf8')).toBe('của người khác');
    expect(await e.callError('audit.export', { path: path.join(dir, 'không có', 'z.jsonl') })).toMatchObject({ code: 'invalid_input', reason: 'target_not_writable' });
    expect(await e.callError('audit.export', { path: path.join(dir, 't.jsonl'), includeTranscripts: true })).toMatchObject({ code: 'unsupported' });
    expect(e.published).toEqual([]);
  });

  it('INV-12: kèm transcript — đọc .jsonl và .jsonl.gz, che secret lại (giá trị env đã biết + khoá tên secret), bỏ dòng hỏng', async () => {
    const home = tmp();
    const e = setup({ home, secretEnvKeys: () => ['MY_PROVIDER_KEY'], env: { MY_PROVIDER_KEY: SECRET } });
    insertSession(e);
    emitMany(e, 2, SID);
    const dir = path.join(home, 'sessions', SID, 'transcript');
    fs.mkdirSync(dir, { recursive: true });
    const l1 = JSON.stringify({ ts: 1, item: { kind: 'text', text: `dùng ${SECRET}` } });
    fs.writeFileSync(path.join(dir, `${RUN}-1.jsonl`), `${l1}\n{hỏng\n`);
    const l2 = JSON.stringify({ ts: 2, item: { kind: 'tool', input: { apiKey: 'abc', note: SECRET } } });
    fs.writeFileSync(path.join(dir, `${RUN}-2.jsonl.gz`), zlib.gzipSync(`${l2}\n`));
    const file = path.join(tmp(), 't.jsonl');
    const { jobId } = await e.call('audit.export', { path: file, includeTranscripts: true });
    expect((await finished(e, jobId)).result).toMatchObject({ count: 2, auditRecorded: true });
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain(SECRET);
    const tr = lines(file).filter((l) => l['kind'] === 'transcript');
    expect(tr).toEqual([
      { kind: 'transcript', sessionId: SID, stepRunId: RUN, turn: 1, ts: 1, item: { kind: 'text', text: `dùng ${REDACTED}` } },
      { kind: 'transcript', sessionId: SID, stepRunId: RUN, turn: 2, ts: 2, item: { kind: 'tool', input: { apiKey: REDACTED, note: REDACTED } } },
    ]);
    expect(e.events.at(-1)).toMatchObject({ type: 'audit_exported', payload: { includeTranscripts: true, count: 2 } });
  });

  it('F13 R6: payload hỏng không làm hỏng bản xuất → payload null + payloadJson nguyên văn', async () => {
    const e = setup();
    emitMany(e, 2);
    e.db.prepare("UPDATE events SET payload_json = '{hỏng' WHERE id = 2").run();
    const file = path.join(tmp(), 'b.jsonl');
    const { jobId } = await e.call('audit.export', { path: file });
    expect((await finished(e, jobId)).state).toBe('done');
    expect(lines(file)[1]).toMatchObject({ id: 2, payload: null, payloadJson: '{hỏng' });
  });

  it('F13 R6: huỷ giữa chừng → cancelled, không để lại file xuất lẫn .part, không ghi audit_exported', async () => {
    const e = setup();
    emitMany(e, 5000);
    const file = path.join(tmp(), 'c.jsonl');
    const { jobId } = await e.call('audit.export', { path: file });
    await new Promise((r) => setImmediate(r));
    expect(await e.call('audit.cancel', { jobId })).toEqual({ cancelled: true });
    for (let i = 0; i < 50 && fs.existsSync(`${file}.part`); i++) await new Promise((r) => setTimeout(r, 5));
    expect(fs.existsSync(file) || fs.existsSync(`${file}.part`)).toBe(false);
    expect(e.events.some((x) => x.type === 'audit_exported')).toBe(false);
  });

  it('F13 R6: lỗi giữa chừng → ném lỗi, xoá .part', async () => {
    const e = setup();
    emitMany(e, 800);
    const file = path.join(tmp(), 'd.jsonl');
    const job = prepareExport(e.services, { path: file, filter: {}, includeTranscripts: false }, {});
    let calls = 0;
    const db = { ...e.db, prepare: (sql: string) => {
      const st = e.db.prepare(sql);
      return { all: (...a: unknown[]) => {
        if (++calls > 1) throw new Error('đĩa hỏng');
        return st.all(...(a as never[]));
      } } as never;
    } } as typeof e.db;
    const ctx = { jobId: 'j', signal: new AbortController().signal, progress: () => {} };
    await expect(runExport({ db, events: e.services.events }, job, ctx, {})).rejects.toThrow('đĩa hỏng');
    expect(fs.existsSync(`${file}.part`) || fs.existsSync(file)).toBe(false);
  });

  it('F13 R6: bị huỷ → dừng đọc ở lô kế tiếp, xoá .part', async () => {
    const e = setup();
    emitMany(e, 2000);
    const file = path.join(tmp(), 'g.jsonl');
    const job = prepareExport(e.services, { path: file, filter: {}, includeTranscripts: false }, {});
    let reads = 0;
    const db = { ...e.db, prepare: (sql: string) => {
      const st = e.db.prepare(sql);
      return { all: (...a: unknown[]) => (reads++, st.all(...(a as never[]))) } as never;
    } } as typeof e.db;
    const ac = new AbortController();
    const ctx = { jobId: 'j', signal: ac.signal, progress: (done: number) => void (done >= 500 && ac.abort()) };
    await expect(runExport({ db, events: e.services.events }, job, ctx, {})).rejects.toThrow('huỷ');
    expect(reads).toBe(1);
    expect(fs.existsSync(`${file}.part`)).toBe(false);
  });

  it('F13 R6: .part xuất hiện sau bước kiểm (tranh chấp) → lỗi, không xoá file tạm của người khác', async () => {
    const e = setup();
    const file = path.join(tmp(), 'f.jsonl');
    const job = prepareExport(e.services, { path: file, filter: {}, includeTranscripts: false }, {});
    fs.writeFileSync(`${file}.part`, 'của người khác');
    const ctx = { jobId: 'j', signal: new AbortController().signal, progress: () => {} };
    await expect(runExport(e.services, job, ctx, {})).rejects.toMatchObject({ code: 'EEXIST' });
    expect(fs.readFileSync(`${file}.part`, 'utf8')).toBe('của người khác');
  });

  it('F13 R4b / Q6: không có khoá audit → vẫn xuất, auditRecorded false', async () => {
    const e = setup({}, null);
    const file = path.join(tmp(), 'e.jsonl');
    const { jobId } = await e.call('audit.export', { path: file });
    expect((await finished(e, jobId)).result).toEqual({ path: file, count: 0, bytes: 0, auditRecorded: false });
    expect(fs.readFileSync(file, 'utf8')).toBe('');
  });
});
