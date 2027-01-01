// T-13-11: `data.cleanup` qua engine thật (DB file better-sqlite3, provider Claude thật trỏ vào thư mục tạm). AC-12-34 phần
// engine: xác nhận → dọn đúng các mục đã xem trước, có event `data_cleanup`; transcript đã nén vẫn xem được
// (`session.transcript`), chuỗi audit vẫn nguyên; phiên của dev và session đã ghim không bị đụng; tắt engine giữa chừng rồi
// mở lại thì dữ liệu còn đủ.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditJobEvent, type AuditKeyring, createEngineClient } from '@aidev/contracts';
import { readTurnText, runtimeOf } from '@aidev/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProviders, type CreateProvidersOptions, type Engine, startEngine } from '../src/index.ts';
import { tempHome, transportPair } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = (p: string, n: number) => `01JF00000000000000000000${p}${n}`;
const line = (text: string) => `${JSON.stringify({ ts: 1, item: { type: 'text', text } })}\n`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

async function open(home: string, codexHome: string, vendors?: Pick<CreateProvidersOptions, 'claude' | 'codex'>) {
  const providers = await createProviders({ e2e: false, isPackaged: false, resourcesPath: '', aidevHome: home, codex: { env: { CODEX_HOME: codexHome } }, ...vendors });
  const errors: unknown[] = [];
  const engine = startEngine({ aidevHome: home, keyring: RING, ...(vendors ? {} : { workflowsDir: null }), providers, now: () => NOW, onError: (e) => errors.push(e) });
  engines.push(engine);
  const pair = transportPair();
  engine.connect(pair.server);
  const client = createEngineClient(pair.client);
  const got: AuditJobEvent[] = [];
  client.subscribe('audit', (evs) => got.push(...evs));
  const finish = (jobId: string) => vi.waitFor(() => {
    const last = got.filter((e) => e.jobId === jobId).at(-1);
    if (!last || last.state === 'running') throw new Error('job chưa xong');
    return last;
  }, { timeout: 10_000, interval: 10 });
  return { engine, client, finish, errors };
}

function seed(engine: Engine, home: string, n: number, texts: string[], o: { pinned?: boolean; sdk?: string; days?: number } = {}): string[] {
  const { db } = engine.services;
  db.prepare("INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)").run();
  db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, pinned, created_at, updated_at, ended_at)
    VALUES (?, ?, 'h1', 't', '{}', 'succeeded', ?, 0, 0, ?)`).run(id('S', n), n, o.pinned ? 1 : 0, NOW - (o.days ?? 8) * DAY);
  db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'a', 1, 1, 'passed')").run(id('R', n), id('S', n));
  return texts.map((text, i) => {
    db.prepare("INSERT INTO agent_turns (id, step_run_id, provider, sdk_session_id) VALUES (?, ?, 'claude', ?)").run(id('T', n * 3 + i), id('R', n), o.sdk ?? null);
    const file = path.join(home, 'sessions', id('S', n), 'transcript', `${id('R', n)}-${i + 1}.jsonl`);
    write(file, text);
    return file;
  });
}

const cleanups = (engine: Engine) => engine.services.db.prepare("SELECT actor, payload_json AS p FROM events WHERE type = 'data_cleanup' ORDER BY id")
  .all<{ actor: string; p: string }>().map((r) => [r.actor, JSON.parse(r.p) as unknown]);

describe('engine-host — data.cleanup (T-13-11)', () => {
  it('AC-12-34: dọn đúng các mục đã xem trước; transcript nén vẫn xem được, chuỗi audit ok, phiên của dev và session ghim còn nguyên', async () => {
    const home = tempHome();
    const codexHome = tempHome('codex home ');
    const { engine, client, finish, errors } = await open(home, codexHome);
    const [turn = ''] = seed(engine, home, 1, [line('xin chào')], { sdk: uuid(1) });
    const [pinned = ''] = seed(engine, home, 2, [line('ghim')], { sdk: uuid(3), pinned: true });
    const claude = (n: number) => path.join(home, 'claude', 'projects', 'C--w', `${uuid(n)}.jsonl`);
    const dev = path.join(codexHome, 'sessions', '2026', '12', '01', `rollout-2026-12-01T00-00-00-${uuid(8)}.jsonl`);
    for (const f of [claude(1), claude(3), claude(9), dev]) write(f, 'x'.repeat(50)); // 9 và rollout: không do aidev ghi
    const before = await client.call('session.transcript', { sessionId: id('S', 1) });

    const plan = await client.call('data.cleanupPreview', {});
    const { jobId } = await client.call('data.cleanup', { planId: plan.planId });
    const last = await finish(jobId);
    expect(last).toMatchObject({ state: 'done', kind: 'cleanup', result: { kinds: plan.kinds.map((k) => ({ ...k, skipped: 0 })) } });
    expect(plan.kinds.map((k) => k.items)).toEqual([1, 0, 1, 0]);
    expect([turn, `${turn}.gz`, pinned, claude(1), claude(3), claude(9), dev].map((f) => fs.existsSync(f))).toEqual([false, true, true, false, true, true, true]);
    expect(await client.call('session.transcript', { sessionId: id('S', 1) })).toEqual(before);
    expect(JSON.stringify(before)).toContain('xin chào');
    expect(cleanups(engine)).toEqual([
      ['user', { kind: 'transcript_gzip', items: 1, bytes: Buffer.byteLength(line('xin chào')) }],
      ['user', { kind: 'sdk_session', items: 1, bytes: 50 }],
    ]);
    const verify = await client.call('audit.verify', {});
    expect((await finish(verify.jobId)).result).toMatchObject({ status: 'ok', count: 2 });
    expect(errors).toEqual([]);
  });

  it.each(['claude', 'codex'] as const)('AC-06-27: %s: một lượt lỗi, chạy tiếp rồi huỷ giữa lượt; dọn → file phiên của cả hai mất, phiên người dùng tự tạo cùng thư mục còn nguyên', async (vendor) => {
    const home = tempHome();
    const codexHome = tempHome('codex home ');
    const file = (n: number) => (vendor === 'claude' ? path.join(home, 'claude', 'projects', 'C--w', `${uuid(n)}.jsonl`) : path.join(codexHome, 'sessions', '2026', '12', '01', `rollout-2026-12-01T00-00-00-${uuid(n)}.jsonl`));
    /** Hãng giả dưới provider thật: mở phiên, ghi file phiên, rồi đứt (lượt 1) hay treo tới khi bị dừng (lượt 2). */
    let n = 0;
    const vendorTurn = async function* (opened: (id: string) => unknown) {
      n += 1;
      write(file(n), 'x'.repeat(50));
      yield opened(uuid(n)) as never;
      if (n === 1) throw new Error('đứt');
      await new Promise(() => undefined);
    };
    const thread = { runStreamed: () => Promise.resolve({ events: vendorTurn((id) => ({ type: 'thread.started', thread_id: id })) }) };
    const { engine, client, finish, errors } = await open(home, codexHome, {
      claude: { env: { ANTHROPIC_API_KEY: 'giả' }, query: ({ options }) => Object.assign(options?.model ? vendorTurn((id) => ({ type: 'system', subtype: 'init', session_id: id })) : [], { close: () => undefined }) as never },
      codex: {
        env: { CODEX_HOME: codexHome, OPENAI_API_KEY: 'giả' }, catalog: () => Promise.resolve([{ slug: 'gpt-6-luna' }]), codex: () => ({ startThread: () => thread, resumeThread: () => thread }) as never,
        deleteThread: (id) => Promise.resolve(fs.rmSync(file(Number(id.slice(-12))))).then(() => true),
      },
    });
    write(file(9), 'của người dùng');
    const turns = () => engine.services.db.prepare('SELECT provider AS p, sdk_session_id AS s, error_code AS e FROM agent_turns ORDER BY id').all();
    const model = (await runtimeOf(engine.services)?.providers.get(vendor)?.listModels())?.[0]?.id ?? '';
    await client.call('settings.update', { security: { readScope: 'unrestricted' }, agents: { roles: { assistant: { chain: [{ provider: vendor, model }] } } } });
    const { session } = await client.call('session.create', { workflowId: 'chat', request: 'một' });
    await vi.waitFor(() => expect(turns()).toHaveLength(1), { timeout: 10_000 });
    const reach = (state: string) => vi.waitFor(async () => expect((await client.call('session.get', { sessionId: session.id })).state).toBe(state), { timeout: 10_000 });
    await reach('failed');
    await client.call('session.resume', { sessionId: session.id });
    await reach('waiting');
    await client.call('input.submit', { sessionId: session.id, text: 'hai' });
    await vi.waitFor(() => expect(n).toBe(2), { timeout: 10_000 });
    await client.call('session.cancel', { sessionId: session.id });
    await vi.waitFor(() => expect(turns()).toEqual([{ p: vendor, s: uuid(1), e: 'internal' }, { p: vendor, s: uuid(2), e: 'aborted' }]), { timeout: 10_000 });
    expect([1, 2, 9].map((i) => fs.existsSync(file(i)))).toEqual([true, true, true]);
    const plan = await client.call('data.cleanupPreview', {});
    expect(plan.kinds.find((k) => k.kind === 'sdk_session')).toEqual({ kind: 'sdk_session', items: 2, bytes: 100 });
    await finish((await client.call('data.cleanup', { planId: plan.planId })).jobId);
    expect([1, 2, 9].map((i) => fs.existsSync(file(i)))).toEqual([false, false, true]);
    expect(errors).toEqual([]);
  });

  it('AC-18-15: đính kèm của session kết thúc 31 ngày và file phiên của SDK cùng mất, dòng ở lại với `cleaned`; mở lại app thì file mồ côi cũng mất', async () => {
    const home = tempHome();
    const codexHome = tempHome('codex home ');
    const { engine, client, finish, errors } = await open(home, codexHome);
    const inputs = (n: number, name: string) => path.join(home, 'sessions', id('S', n), 'inputs', name.repeat(64));
    const claude = path.join(home, 'claude', 'projects', 'C--w', `${uuid(1)}.jsonl`);
    write(claude, 'x'.repeat(50));
    for (const n of [1, 2]) {
      seed(engine, home, n, [line('a')], { sdk: uuid(n), days: n === 1 ? 31 : 29 });
      write(inputs(n, 'a'), 'chữ');
      engine.services.db.prepare(`INSERT INTO session_inputs (id, session_id, position, kind, name, media_type, bytes, chars, encoding, masked, hash, state, created_at)
        VALUES (?, ?, 0, 'text', 'a.txt', 'text/plain', 5, 3, 'utf-8', 0, ?, 'kept', 0)`).run(id('N', n), id('S', n), 'a'.repeat(64));
    }
    const plan = await client.call('data.cleanupPreview', {});
    expect(plan.kinds.at(-1)).toEqual({ kind: 'attachments', items: 1, bytes: 5 });
    await finish((await client.call('data.cleanup', { planId: plan.planId })).jobId);
    expect([inputs(1, 'a'), inputs(2, 'a'), claude].map((f) => fs.existsSync(f))).toEqual([false, true, false]);
    expect(await client.call('attachment.get', { id: id('N', 1) }).catch((e: { error: unknown }) => e.error)).toMatchObject({ code: 'not_found', reason: 'cleaned' });
    expect(errors).toEqual([]);
    engine.close();

    write(inputs(2, 'b'), 'sót');
    await open(home, codexHome);
    await vi.waitFor(() => expect(fs.existsSync(inputs(2, 'b'))).toBe(false), { timeout: 5000, interval: 10 });
    expect(fs.existsSync(inputs(2, 'a'))).toBe(true);
  });

  it('F13 R9: xoá transcript của session → góp ý PR đã đọc (T-10-37) và tiến độ kit (T-05-55) của session đó cũng bị xoá', async () => {
    const home = tempHome();
    const { engine, client, finish, errors } = await open(home, tempHome('codex home '));
    await client.call('settings.update', { retention: { purgeTranscripts: { enabled: true, days: 7 } } });
    const { db } = engine.services;
    db.exec("INSERT INTO projects (id, name, path, created_at) VALUES ('p', 'p', 'p', 1)");
    for (const n of [1, 2]) {
      seed(engine, home, n, [line('một')], { pinned: n === 2 });
      db.prepare("INSERT INTO pr_watch (pr_url, project_id, session_id) VALUES (?, 'p', ?)").run(`https://github.com/a/b/pull/${n}`, id('S', n));
      db.prepare("INSERT INTO workflow_kits (session_id, step_run_id, turn, files_json, items_json, created_at, updated_at) VALUES (?, ?, 1, '[]', '[]', 1, 1)").run(id('S', n), id('R', n));
    }
    const plan = await client.call('data.cleanupPreview', {});
    await finish((await client.call('data.cleanup', { planId: plan.planId })).jobId);
    expect(db.prepare('SELECT session_id AS s FROM pr_watch').all()).toEqual([{ s: id('S', 2) }]);
    expect(db.prepare('SELECT session_id AS s FROM workflow_kits').all()).toEqual([{ s: id('S', 2) }]);
    expect(errors).toEqual([]);
  });

  it('F13 R9, INV-03: tắt engine giữa lúc nén → phần đã nén có event, phần còn lại nguyên văn; mở lại dọn tiếp được', async () => {
    const home = tempHome();
    const codexHome = tempHome('codex home ');
    const a = await open(home, codexHome);
    const big = line(randomBytes(3_000_000).toString('base64'));
    const texts = [line('một'), big, line('ba')];
    const files = seed(a.engine, home, 1, texts);
    const plan = await a.client.call('data.cleanupPreview', {});
    await a.client.call('data.cleanup', { planId: plan.planId });
    await vi.waitFor(() => expect(fs.existsSync(`${files[1]}.gz.part`)).toBe(true), { timeout: 10_000, interval: 1 });
    a.engine.close();
    await vi.waitFor(() => expect(fs.existsSync(`${files[1]}.gz.part`)).toBe(false), { timeout: 10_000, interval: 5 });
    const read = () => files.map((f) => readTurnText(fs.existsSync(f) ? f : `${f}.gz`));
    expect(read()).toEqual(texts);
    expect(files.map((f) => fs.existsSync(f))).toEqual([false, true, true]);
    expect(a.errors).toEqual([]);

    const b = await open(home, codexHome);
    expect(cleanups(b.engine)).toEqual([['user', { kind: 'transcript_gzip', items: 1, bytes: Buffer.byteLength(texts[0] ?? '') }]]);
    const again = await b.client.call('data.cleanupPreview', {});
    const { jobId } = await b.client.call('data.cleanup', { planId: again.planId });
    expect((await b.finish(jobId)).result).toMatchObject({ kinds: [{ items: 2, skipped: 0 }, {}, {}, {}] });
    expect(read()).toEqual(texts);
    expect(files.map((f) => fs.existsSync(f))).toEqual([false, false, false]);
  });
});
