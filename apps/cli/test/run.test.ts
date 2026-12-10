// T-04-17 / T-02-04: `aidev-cli run` — kiểm đầu vào bằng cùng `validateSessionInput` với UI (bộ case dùng chung),
// tạo session qua Engine API, chờ session dừng, in câu trả lời; engine headless với `AIDEV_HOME` riêng.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApiFailure, apiError, type EngineApi, type SessionInputRaw, type Workflow } from '@aidev/contracts';
import { SESSION_INPUT_CASES } from '@aidev/contracts/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT_FAILED, EXIT_INPUT, EXIT_OK, parseRunArgs, runCli, startCliEngine } from '../src/index.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const SID = '01JF0000000000000000000S01';

/** Engine API giả: ghi lại lời gọi; `workflow.get` trả `workflow`; session dừng ở `state`. */
function stubApi(workflow: Workflow, o: { state?: string; failCreate?: ApiFailure } = {}) {
  const calls: { name: string; input: unknown }[] = [];
  const api = {
    call(name: string, input: unknown) {
      calls.push({ name, input });
      switch (name) {
        case 'workflow.get':
          return Promise.resolve({ workflow, source: 'builtin', hash: '0'.repeat(64) });
        case 'project.register':
          return Promise.resolve({ project: { id: '01JF0000000000000000000P01' } });
        case 'session.create':
          return o.failCreate ? Promise.reject(o.failCreate) : Promise.resolve({ session: { id: SID } });
        case 'session.get':
          return Promise.resolve({ id: SID, state: o.state ?? 'waiting', waitingFor: 'input', stateReason: null });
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

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), sleep: () => Promise.resolve() } };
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

  it('parseRunArgs: --param lặp → danh sách, --timeout giây, lệnh lạ / thiếu workflowId → lỗi', () => {
    expect(parseRunArgs(['run', 'ticket', '--param', 'tag=a', '--param', 'tag=b', '--param', 'n=1', '--timeout', '5', '--fake-agent'])).toEqual({
      workflowId: 'ticket', params: { tag: ['a', 'b'], n: '1' }, fakeAgent: true, timeoutMs: 5000,
    });
    expect(() => parseRunArgs(['verify'])).toThrow(/không hỗ trợ/);
    expect(() => parseRunArgs(['run'])).toThrow(/thiếu workflowId/);
    expect(() => parseRunArgs(['run', 'a', '--x'])).toThrow(/tham số lạ/);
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
