// T-04-17 / T-02-04: `aidev-cli run` — kiểm đầu vào bằng cùng `validateSessionInput` với UI (bộ case dùng chung),
// tạo session qua Engine API, chờ session dừng, in câu trả lời; engine headless với `AIDEV_HOME` riêng.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiFailure, apiError, type EngineApi, type SessionInputRaw, type Workflow } from '@aidev/contracts';
import { SESSION_INPUT_CASES } from '@aidev/contracts/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT_FAILED, EXIT_INPUT, EXIT_OK, EXIT_WAITING_APPROVAL, parseCliArgs, parseRunArgs, runCli, startCliEngine } from '../src/index.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const SID = '01JF0000000000000000000S01';

/** Engine API giả: ghi lại lời gọi; `workflow.get` trả `workflow`; session dừng ở `state`. */
function stubApi(workflow: Workflow, o: {
  state?: string; waitingFor?: string | null; resumable?: boolean; failCreate?: ApiFailure; registerFail?: ApiFailure; steps?: unknown[];
} = {}) {
  const calls: { name: string; input: unknown }[] = [];
  const api = {
    call(name: string, input: unknown) {
      calls.push({ name, input });
      switch (name) {
        case 'workflow.get':
          return Promise.resolve({ workflow, source: 'builtin', hash: '0'.repeat(64) });
        case 'project.register':
          return o.registerFail ? Promise.reject(o.registerFail) : Promise.resolve({ project: { id: '01JF0000000000000000000P01' } });
        case 'session.create':
          return o.failCreate ? Promise.reject(o.failCreate) : Promise.resolve({ session: { id: SID } });
        case 'session.get':
          return Promise.resolve({
            id: SID, projectId: null, state: o.state ?? 'waiting', waitingFor: o.waitingFor === undefined ? 'input' : o.waitingFor, stateReason: null,
            resumable: o.resumable ?? false, currentStepId: 'approve',
          });
        case 'session.steps':
          return Promise.resolve({ items: o.steps ?? [] });
        case 'session.resume':
          return Promise.resolve({ session: { id: SID } });
        case 'session.transcript':
          return Promise.resolve({
            items: [{ id: 'x', stepRunId: SID, turn: 1, ts: 1, item: { type: 'done', sdkSessionId: 's', finalText: 'trả lời' } }],
            nextCursor: null,
          });
        default:
          return Promise.reject(new ApiFailure(apiError('not_found', name)));
      }
    },
    subscribe: () => () => {},
  } as unknown as EngineApi;
  return { api, calls };
}

/** Đồng hồ giả tiến 1 phút mỗi lần đọc: session không dừng → hết hạn chờ (30 phút) sau ~30 lượt, không treo test. */
function io() {
  const out: string[] = [];
  const err: string[] = [];
  let t = 0;
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), sleep: () => Promise.resolve(), now: () => (t += 60_000) } };
}

/** Đầu vào thô của bộ case → argv như người dùng gõ (giá trị thành chuỗi; danh sách → `--param` lặp). */
function toArgv(workflowId: string, input: SessionInputRaw): string[] {
  const argv = ['run', workflowId];
  if (typeof input.request === 'string') argv.push('--request', input.request);
  for (const [k, v] of Object.entries((input.params ?? {}) as Record<string, unknown>)) {
    for (const one of Array.isArray(v) ? v : [v]) argv.push('--param', `${k}=${String(one)}`);
  }
  return argv;
}

/** Case diễn đạt được bằng dòng lệnh: `params` vắng hoặc là object, mọi giá trị là chuỗi / danh sách chuỗi. */
const allStrings = (input: SessionInputRaw) =>
  (input.params === undefined || (typeof input.params === 'object' && input.params !== null && !Array.isArray(input.params))) &&
  Object.values((input.params ?? {}) as Record<string, unknown>).every((v) => typeof v === 'string' || (Array.isArray(v) && v.length > 0));

describe('aidev-cli run — kiểm đầu vào dùng chung với UI (AC-02-08)', () => {
  for (const c of SESSION_INPUT_CASES.filter((x) => allStrings(x.input))) {
    it(`AC-02-08 · ${c.name}`, async () => {
      const { api, calls } = stubApi(c.workflow);
      const t = io();
      const code = await runCli(toArgv(c.workflow.id, c.input), api, t.io);
      const create = calls.find((x) => x.name === 'session.create')?.input as { request?: string; params: unknown } | undefined;
      if (c.expected.ok) {
        expect(code).toBe(EXIT_OK);
        expect(create?.params).toEqual(c.expected.value.params);
        expect(create?.request ?? null).toEqual(c.expected.value.request);
      } else {
        expect(code).toBe(EXIT_INPUT);
        expect(create).toBeUndefined();
        expect(JSON.parse(t.err[0] ?? '{}')).toEqual({ error: c.expected.code, fieldErrors: c.expected.fieldErrors });
      }
    });
  }

  it('AC-02-08: bộ case dùng chung có ít nhất một case hợp lệ và một case lỗi chạy qua CLI', () => {
    const used = SESSION_INPUT_CASES.filter((x) => allStrings(x.input));
    expect(used.some((c) => c.expected.ok)).toBe(true);
    expect(used.some((c) => !c.expected.ok)).toBe(true);
  });
});

describe('aidev-cli run — luồng chạy (T-04-17)', () => {
  const chat = SESSION_INPUT_CASES[0]?.workflow as Workflow;

  it('in câu trả lời ra stdout, trạng thái ra stderr; waiting / succeeded → 0; failed → 1', async () => {
    const ok = io();
    expect(await runCli(['run', chat.id, '--request', 'xin chào', '--project', 'C:/repo'], stubApi(chat).api, ok.io)).toBe(EXIT_OK);
    expect(ok.out).toEqual(['trả lời']);
    expect(JSON.parse(ok.err.at(-1) ?? '{}')).toMatchObject({ session: SID, state: 'waiting', waitingFor: 'input' });
    const bad = io();
    expect(await runCli(['run', chat.id, '--request', 'x'], stubApi(chat, { state: 'failed' }).api, bad.io)).toBe(EXIT_FAILED);
  });

  it('lỗi engine (validation_failed của session.create) → JSON một dòng, mã 2; tham số sai → mã 2', async () => {
    const fail = new ApiFailure(apiError('validation_failed', 'x', { fieldErrors: { request: 'too_long' } }));
    const t = io();
    expect(await runCli(['run', chat.id, '--request', 'x'], stubApi(chat, { failCreate: fail }).api, t.io)).toBe(EXIT_INPUT);
    expect(JSON.parse(t.err[0] ?? '{}')).toEqual({ error: 'validation_failed', message: 'x', fieldErrors: { request: 'too_long' } });
    const a = io();
    expect(await runCli(['run', chat.id, '--param', 'khong-co-dau-bang'], stubApi(chat).api, a.io)).toBe(EXIT_INPUT);
    expect(JSON.parse(a.err[0] ?? '{}')).toMatchObject({ error: 'invalid_args' });
  });

  it('INV-12: khoá trong câu lỗi bị che ở mọi dòng lỗi ghi ra stderr (tham số sai, lỗi engine, lỗi khác)', async () => {
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const lines = async (args: string[], failCreate?: Error) => {
      const t = io();
      expect(await runCli(args, stubApi(chat, failCreate ? { failCreate: failCreate as ApiFailure } : {}).api, t.io)).not.toBe(EXIT_OK);
      return t.err.join('\n');
    };
    const go = ['run', chat.id, '--request', 'x'];
    for (const text of [await lines(['run', chat.id, `--${key}`]), await lines(go, new ApiFailure(apiError('internal', `hỏng ${key}`))), await lines(go, new Error(`hỏng ${key}`))]) {
      expect(text).toContain('[REDACTED]');
      expect(text).not.toContain(key);
    }
  });

  it('INV-12: khoá nằm ở tên tham số bị che khi in lại, cả lúc kiểm ở CLI và lúc engine từ chối', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const engine = new ApiFailure(apiError('validation_failed', 'x', { fieldErrors: { [`params.${key}`]: 'too_long' } }));
    for (const [args, api] of [[['--param', `${key}=1`], stubApi(chat).api], [[], stubApi(chat, { failCreate: engine }).api]] as const) {
      const t = io();
      expect(await runCli(['run', chat.id, '--request', 'x', ...args], api, t.io)).toBe(EXIT_INPUT);
      expect(Object.keys((JSON.parse(t.err[0] ?? '{}') as { fieldErrors: object }).fieldErrors)).toEqual(['params.[REDACTED]']);
    }
  });

  it('INV-12: khoá trong câu lỗi lúc chưa chạy được lệnh (`main.ts`) cũng bị che', () => {
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev cli '));
    dirs.push(dir);
    const main = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main.ts');
    const missing = path.join(dir, `${key}.yaml`);
    const r = spawnSync(process.execPath, [main, 'run', 'chat', '--fake-script', missing], { encoding: 'utf8', env: { ...process.env, AIDEV_HOME: path.join(dir, 'home') } });
    expect(r.status).toBe(EXIT_INPUT);
    expect(r.stderr).toContain('invalid_fake_script');
    expect(r.stderr).toContain('[REDACTED]');
    expect(r.stderr).not.toContain(key);
  }, 60_000);

  it('parseRunArgs: --param lặp → danh sách, --timeout giây, lệnh lạ / thiếu workflowId → lỗi', () => {
    expect(parseRunArgs(['run', 'ticket', '--param', 'tag=a', '--param', 'tag=b', '--param', 'n=1', '--timeout', '5', '--fake-agent'])).toEqual({
      workflowId: 'ticket', params: { tag: ['a', 'b'], n: '1' }, fakeAgent: true, timeoutMs: 5000,
    });
    expect(() => parseRunArgs(['verify'])).toThrow(/không hỗ trợ/);
    expect(() => parseRunArgs(['run'])).toThrow(/thiếu workflowId/);
    expect(() => parseRunArgs(['run', 'a', '--x'])).toThrow(/tham số lạ/);
  });
});

describe('aidev-cli run — workflow của project (T-05-13)', () => {
  const chat = SESSION_INPUT_CASES[0]?.workflow as Workflow;
  const SHA = 'c'.repeat(40);
  const trust = (workflow: boolean, commands: boolean) =>
    new ApiFailure(apiError('trust_required', 'chặn', {
      trust: {
        projectId: '01JF0000000000000000000P01',
        added: commands ? [{ kind: 'check.run', name: 'test', run: 'pnpm test', file: '.aidev/checks.yaml' }] : [],
        changed: [],
        removed: [],
        ...(workflow ? { workflow: { id: chat.id, configSha: SHA, files: [{ kind: 'prompt' as const, path: '.aidev/workflows/p\u001b[2J.md', reason: 'changed' as const }] } } : {}),
      },
    }));

  it('AC-05-18: session.create gửi expectedWorkflow = source + hash của workflow.get vừa đọc', async () => {
    const s = stubApi(chat);
    expect(await runCli(['run', chat.id, '--request', 'x', '--project', 'C:/repo'], s.api, io().io)).toBe(EXIT_OK);
    const get = s.calls.find((c) => c.name === 'workflow.get');
    const create = s.calls.find((c) => c.name === 'session.create')?.input as { expectedWorkflow?: unknown };
    expect(get?.input).toEqual({ id: chat.id, projectId: '01JF0000000000000000000P01' });
    expect(create.expectedWorkflow).toEqual({ source: 'builtin', hash: '0'.repeat(64) });
  });

  it('AC-05-17, INV-10: workflow chưa tin cậy → mã 1, nói rõ file chưa tin cậy và hướng dẫn mở app; không gọi lệnh tin cậy, không theo dõi session', async () => {
    const s = stubApi(chat, { failCreate: trust(true, false) });
    const t = io();
    expect(await runCli(['run', chat.id, '--request', 'x', '--project', 'C:/repo'], s.api, t.io)).toBe(EXIT_FAILED);
    expect(t.err[0]).toContain(`workflow "${chat.id}" của project chưa được tin cậy đúng nội dung ở commit ${SHA.slice(0, 12)}`);
    expect(t.err[0]).toContain('prompt ".aidev/workflows/p\\u001b[2J.md" (changed)');
    expect(t.err[0]).toContain('trong app aidev');
    expect(t.err[0]).not.toContain('lệnh của .aidev/');
    // Tên file của repo không đưa ký tự điều khiển vào terminal.
    expect(t.err.join('\n')).not.toContain('\u001b');
    expect(JSON.parse(t.err[1] ?? '{}')).toMatchObject({ error: 'trust_required' });
    expect(s.calls.map((c) => c.name)).not.toContain('workflow.trust');
    expect(s.calls.map((c) => c.name)).not.toContain('session.get');
  });

  it('INV-21: chỉ lệnh của .aidev/ cần tin cậy → câu cũ; cả lệnh và workflow → nói cả hai', async () => {
    const only = io();
    expect(await runCli(['run', chat.id, '--request', 'x'], stubApi(chat, { failCreate: trust(false, true) }).api, only.io)).toBe(EXIT_FAILED);
    expect(only.err[0]).toMatch(/^project cần tin cậy lệnh của \.aidev\/ trước\. CLI không có lệnh tin cậy/);
    const both = io();
    expect(await runCli(['run', chat.id, '--request', 'x'], stubApi(chat, { failCreate: trust(true, true) }).api, both.io)).toBe(EXIT_FAILED);
    expect(both.err[0]).toMatch(/^project cần tin cậy lệnh của \.aidev\/ trước; workflow /);
  });

  it('AC-05-18: workflow_changed → mã 1, báo workflow vừa đổi và chạy lại lệnh; không tạo gì', async () => {
    const changed = new ApiFailure(apiError('conflict', 'đổi', { reason: 'workflow_changed' }));
    const s = stubApi(chat, { failCreate: changed });
    const t = io();
    expect(await runCli(['run', chat.id, '--request', 'x'], s.api, t.io)).toBe(EXIT_FAILED);
    expect(t.err[0]).toContain('workflow vừa đổi ở base');
    expect(t.err[0]).toContain('chạy lại lệnh');
    expect(JSON.parse(t.err[1] ?? '{}')).toMatchObject({ error: 'conflict' });
    expect(s.calls.map((c) => c.name)).not.toContain('session.get');
  });
});

describe('aidev-cli — engine headless trong process', () => {
  it('cần AIDEV_HOME riêng; từ chối thư mục của app desktop (có audit-keys.json)', async () => {
    await expect(startCliEngine({ env: {}, fakeAgent: true })).rejects.toMatchObject({ code: 'aidev_home_missing' });
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev cli '));
    dirs.push(home);
    fs.writeFileSync(path.join(home, 'audit-keys.json'), '{}');
    await expect(startCliEngine({ env: { AIDEV_HOME: home }, fakeAgent: true })).rejects.toMatchObject({ code: 'desktop_home' });
  });

  it('Engine API thật qua transport trong bộ nhớ: ping trả lời; lỗi API in thành JSON một dòng', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev cli '));
    dirs.push(home);
    const cli = await startCliEngine({ env: { AIDEV_HOME: home }, fakeAgent: true });
    try {
      await expect(cli.api.call('ping', {})).resolves.toMatchObject({ pong: true });
      const t = io();
      const code = await runCli(['run', 'khong-co-workflow', '--request', 'x', '--fake-agent'], cli.api, t.io);
      expect(code).not.toBe(EXIT_OK);
      expect(JSON.parse(t.err[0] ?? '{}')).toHaveProperty('error');
    } finally {
      await cli.close();
    }
    expect(fs.existsSync(path.join(home, 'aidev.db'))).toBe(true);
  });
});

describe('aidev-cli — chờ duyệt, resume, tiến độ (T-06-36)', () => {
  const chat = SESSION_INPUT_CASES[0]?.workflow as Workflow;
  const step = (stepId: string, uses: string, state: string, attempts: number, extra: object = {}) => ({
    stepId, uses, auto: false, state, attempts, durationMs: null, lastStepRunId: null, loop: null, decision: null, ...extra,
  });

  it('T-06-36, Q5-F06-5: waiting(approval) → mã 3, hướng dẫn chạy workflow trong app; tiến độ từng bước ra stderr', async () => {
    const t = io();
    const steps = [step('plan', 'agent', 'passed', 1), step('code', 'agent', 'passed', 2, { loop: { count: 1, max: 3 } }), step('policy', 'policy', 'not_started', 0, { auto: true })];
    const s = stubApi(chat, { waitingFor: 'approval', steps });
    expect(await runCli(['run', chat.id, '--request', 'x'], s.api, t.io)).toBe(EXIT_WAITING_APPROVAL);
    expect(t.err).toContain('bước plan (agent): passed, lần 1');
    expect(t.err).toContain('bước code (agent): passed, lần 2 ↺ 1/3');
    expect(t.err.join('\n')).not.toContain('bước policy');
    expect(t.err.join('\n')).toMatch(/chờ duyệt ở bước approve.*INV-10.*chạy trong app aidev/);
    // App không thấy session của CLI (`AIDEV_HOME` riêng) nên không hướng dẫn duyệt rồi `resume`.
    expect(t.err.join('\n')).not.toContain('aidev-cli resume');
    expect(JSON.parse(t.err.at(-1) ?? '{}')).toMatchObject({ session: SID, state: 'waiting', waitingFor: 'approval', prUrl: null });
    // Không có đường duyệt nào trong CLI: không gọi approval.* / project.trust.
    expect(s.calls.filter((c) => /^approval\.|trust/.test(c.name))).toEqual([]);
  });

  it('T-06-36: resume — còn chờ duyệt → mã 3, không gọi session.resume; paused / failed resumable → session.resume; failed hẳn → 1', async () => {
    const waiting = stubApi(chat, { waitingFor: 'approval' });
    expect(await runCli(['resume', SID], waiting.api, io().io)).toBe(EXIT_WAITING_APPROVAL);
    expect(waiting.calls.some((c) => c.name === 'session.resume')).toBe(false);
    for (const o of [{ state: 'paused', waitingFor: null }, { state: 'failed', waitingFor: null, resumable: true }]) {
      const s = stubApi(chat, o);
      const t = io();
      expect(await runCli(['resume', SID], s.api, t.io)).toBe(EXIT_FAILED);
      expect(s.calls.filter((c) => c.name === 'session.resume')).toEqual([{ name: 'session.resume', input: { sessionId: SID } }]);
      expect(t.err.join('\n')).toContain(`aidev-cli resume ${SID}`);
    }
    const dead = stubApi(chat, { state: 'failed', waitingFor: null, resumable: false });
    expect(await runCli(['resume', SID], dead.api, io().io)).toBe(EXIT_FAILED);
    expect(dead.calls.some((c) => c.name === 'session.resume')).toBe(false);
  });

  it('T-06-36: --project đã đăng ký trong AIDEV_HOME của CLI (conflict duplicate) → dùng lại project; conflict khác → lỗi', async () => {
    const dup = new ApiFailure(apiError('conflict', 'x', { reason: 'duplicate', details: { projectId: '01JF0000000000000000000P09', path: 'C:/repo' } }));
    const s = stubApi(chat, { registerFail: dup });
    expect(await runCli(['run', chat.id, '--request', 'x', '--project', 'C:/repo'], s.api, io().io)).toBe(EXIT_OK);
    expect(s.calls.find((c) => c.name === 'session.create')?.input).toMatchObject({ projectId: '01JF0000000000000000000P09' });
    const other = stubApi(chat, { registerFail: new ApiFailure(apiError('conflict', 'x', { reason: 'fetch_failed' })) });
    expect(await runCli(['run', chat.id, '--request', 'x', '--project', 'C:/repo'], other.api, io().io)).toBe(EXIT_FAILED);
    expect(other.calls.some((c) => c.name === 'session.create')).toBe(false);
  });

  it('T-06-36: parseCliArgs — resume <id>, --fake-script kéo theo fakeAgent; lệnh duyệt / tin cậy không tồn tại', () => {
    expect(parseCliArgs(['resume', SID, '--fake-script', 'k.yaml', '--timeout', '2'])).toEqual({
      command: 'resume', sessionId: SID, fakeAgent: true, fakeScript: 'k.yaml', timeoutMs: 2000,
    });
    expect(parseCliArgs(['run', 'implement', '--fake-script', 'k.yaml'])).toMatchObject({ command: 'run', workflowId: 'implement', fakeAgent: true, fakeScript: 'k.yaml' });
    expect(() => parseCliArgs(['resume'])).toThrow(/thiếu sessionId/);
    expect(() => parseCliArgs(['resume', 'a', 'b'])).toThrow(/thừa tham số/);
    expect(() => parseCliArgs(['resume', 'a', '--project', 'x'])).toThrow(/tham số lạ/);
    for (const cmd of ['approve', 'reject', 'trust', 'approval.decide']) expect(() => parseCliArgs([cmd, 'x'])).toThrow(/không hỗ trợ/);
  });
});
