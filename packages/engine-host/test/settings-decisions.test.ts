// T-12-22: nhóm `decisions` của settings qua router trên engine thật (F12 R18) và quét khoá Jev giả (AC-12-17): không có
// trong DB, log, gói chẩn đoán, env của process agent.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AgentEvent, type AgentRunInput, type AuditKeyring, DEFAULT_DECISIONS_APP_SETTINGS } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { unzip } from '@aidev/kernel/testing';
import type { ClaudeQueryFn } from '@aidev/provider-claude';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProviders, decisionsSettingsReader, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
/** Khoá giả dựng lúc chạy (secret-scan không báo nhầm); chỉ gồm chữ / số / `_` nên lọt được regex tên biến env. */
const FAKE_KEY = ['ts', 'live', 'Q7w'.repeat(12)].join('_');
/** Tên biến khoá tuỳ chỉnh không có chữ KEY / TOKEN / SECRET (bộ che theo tên biến không bắt được). */
const KEY_ENV = 'JEV_ACCESS_VAL';

const engines: Engine[] = [];
afterEach(() => {
  engines.splice(0).forEach((e) => e.close());
  vi.unstubAllEnvs();
});

type Res = { ok: boolean; output?: never; error?: { code: string; reason?: string } };

function boot(home = tempHome(), dbFile: string = ':memory:') {
  const logs: string[] = [];
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile, providers: createProviderRegistry(), onError: (e) => logs.push(String(e)) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown): Promise<Res> =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  return { engine, home, logs, call };
}

/** Mọi byte trong thư mục (DB, WAL, log…), đọc dạng utf8. */
function dirText(dir: string): string {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out.push(fs.readFileSync(path.join(e.parentPath, e.name)).toString('utf8'));
  }
  return out.join('\n');
}

describe('engine-host — settings nhóm decisions (T-12-22, F12 R18)', () => {
  it('AC-12-14 (cài đặt): mặc định typesafe + TYPESAFE_API_KEY + jev-1.14.0 + 15 s + 50 lượt; sửa qua settings.update, giữ sau khởi động lại; engine-host đọc lại ngay', async () => {
    const home = tempHome();
    const db = path.join(home, 'aidev.db');
    const a = boot(home, db);
    const got = (await a.call('query', 'settings.get', {})) as { ok: boolean; output: { decisions: unknown } };
    expect(got.output.decisions).toEqual(DEFAULT_DECISIONS_APP_SETTINGS);
    expect(DEFAULT_DECISIONS_APP_SETTINGS).toMatchObject({ profile: 'typesafe', keyEnv: 'TYPESAFE_API_KEY', model: 'jev-1.14.0', timeoutMs: 15_000, callsPerSession: 50 });
    const read = decisionsSettingsReader(a.engine.services);
    const next = { profile: 'aimlapi', model: 'typesafe/jev-1.14', keyEnv: KEY_ENV, timeoutMs: 5000, callsPerSession: 1000 };
    const res = await a.call('command', 'settings.update', { decisions: next });
    expect(res.ok).toBe(true);
    expect(read()).toEqual({ ...DEFAULT_DECISIONS_APP_SETTINGS, ...next });
    expect((await a.call('command', 'settings.update', { decisions: { timeoutMs: 30_000 } })).ok).toBe(true);
    a.engine.close();
    const b = boot(home, db);
    const again = (await b.call('query', 'settings.get', {})) as { output: { decisions: unknown } };
    expect(again.output.decisions).toEqual({ ...DEFAULT_DECISIONS_APP_SETTINGS, ...next, timeoutMs: 30_000 });
  });

  it('F12 R18 (.strict, khoảng): timeout ngoài 5–30 s, trần lượt ngoài 1–1000, khoá lạ (giá trị khoá), model không ghim theo profile → invalid_input, không lưu', async () => {
    const { engine, call } = boot();
    const bad = [
      { timeoutMs: 4999 }, { timeoutMs: 30_001 }, { timeoutMs: 15_000.5 },
      { callsPerSession: 0 }, { callsPerSession: 1001 },
      { apiKey: FAKE_KEY },
      { model: 'jev-1.14' }, { model: 'jev-latest' },
      { profile: 'aimlapi' },
      { keyEnv: '1BAD' }, { keyEnv: 'BAD-NAME' },
    ];
    for (const decisions of bad) expect((await call('command', 'settings.update', { decisions })).error?.code, JSON.stringify(decisions)).toBe('invalid_input');
    expect(engine.services.db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'decisions'").get<{ n: number }>()?.n).toBe(0);
  });

  it('AC-12-17: tên biến khoá trùng biến luôn có trong env agent (02 §5) hay khoá audit → invalid_input decision_key_env_reserved', async () => {
    const { call } = boot();
    for (const keyEnv of ['PATH', 'Path', 'USERPROFILE', 'TEMP', 'GIT_TERMINAL_PROMPT', 'AIDEV_AUDIT_KEY_HEX']) {
      const res = await call('command', 'settings.update', { decisions: { keyEnv } });
      expect(res.error, keyEnv).toMatchObject({ code: 'invalid_input', reason: 'decision_key_env_reserved' });
    }
    expect((await call('command', 'settings.update', { decisions: { keyEnv: 'MY_JEV_KEY' } })).ok).toBe(true);
  });

  it('AC-12-17: dán nhầm giá trị khoá vào ô tên biến → invalid_input decision_key_env_is_value; khoá không vào DB, phản hồi, log', async () => {
    vi.stubEnv('TYPESAFE_API_KEY', FAKE_KEY);
    const home = tempHome();
    const { engine, logs, call } = boot(home, path.join(home, 'aidev.db'));
    const res = await call('command', 'settings.update', { decisions: { keyEnv: FAKE_KEY } });
    expect(res.error).toMatchObject({ code: 'invalid_input', reason: 'decision_key_env_is_value' });
    expect(JSON.stringify(res)).not.toContain(FAKE_KEY);
    // Đã đổi sang biến khác: dán khoá của biến đang dùng cũng bị từ chối.
    vi.stubEnv(KEY_ENV, `${FAKE_KEY}2`);
    expect((await call('command', 'settings.update', { decisions: { keyEnv: KEY_ENV } })).ok).toBe(true);
    expect((await call('command', 'settings.update', { decisions: { keyEnv: `${FAKE_KEY}2` } })).error?.reason).toBe('decision_key_env_is_value');
    engine.close();
    const all = dirText(home);
    expect(all).toContain(KEY_ENV);
    expect(all).not.toContain(FAKE_KEY);
    expect(logs.join('\n')).not.toContain(FAKE_KEY);
  });

  it('AC-12-17: khoá giả ở biến tuỳ chỉnh (tên không có KEY / TOKEN) không có trong DB, log, gói chẩn đoán (che theo decisions.keyEnv)', async () => {
    vi.stubEnv(KEY_ENV, FAKE_KEY);
    const home = tempHome();
    const { engine, logs, call } = boot(home, path.join(home, 'aidev.db'));
    expect((await call('command', 'settings.update', { decisions: { keyEnv: KEY_ENV } })).ok).toBe(true);
    // Log kỹ thuật lỡ có giá trị khoá (ví dụ lỗi in env) → gói phải che.
    fs.mkdirSync(path.join(home, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(home, 'logs', 'engine-20261218.log'), `{"level":"error","msg":"jev lỗi, env=${FAKE_KEY}"}\n`);
    const target = tempHome('aidev xuất chẩn đoán ');
    const exp = (await call('command', 'diagnostics.export', { targetDir: target })) as Res & { output: { path: string } };
    expect(exp.ok).toBe(true);
    const files = unzip(fs.readFileSync(exp.output.path));
    const bundle = [...files.values()].map((b) => b.toString('utf8')).join('\n');
    expect(files.has('logs/engine-20261218.log')).toBe(true);
    expect(bundle).toContain('[REDACTED]');
    expect(bundle).not.toContain(FAKE_KEY);
    expect(JSON.parse(files.get('settings.json')?.toString('utf8') ?? '{}')).toHaveProperty('decisions.keyEnv', KEY_ENV);
    engine.close();
    fs.rmSync(path.join(home, 'logs', 'engine-20261218.log'));
    expect(dirText(home)).not.toContain(FAKE_KEY);
    expect(logs.join('\n')).not.toContain(FAKE_KEY);
  });

  it('AC-12-17: env của process agent không có khoá Jev ở biến mặc định lẫn biến tuỳ chỉnh', async () => {
    const seen: Record<string, string | undefined>[] = [];
    const query: ClaudeQueryFn = ({ options }) => {
      seen.push({ ...(options?.env ?? {}) });
      return Object.assign((async function* () {})(), { close: () => {} });
    };
    const env = { PATH: 'C:\\Windows\\system32', TYPESAFE_API_KEY: FAKE_KEY, [KEY_ENV]: `${FAKE_KEY}2` };
    const registry = await createProviders({ e2e: false, resourcesPath: '', isPackaged: false, claude: { query, env } });
    const input = { prompt: 'xin chào', cwd: 'C:\\repo', model: 'claude-sonnet', profile: 'none', persistSession: false, limits: { maxTurns: 3, timeoutMin: 1 }, signal: new AbortController().signal };
    const events: AgentEvent[] = [];
    for await (const e of registry.get('claude')?.run(input as unknown as AgentRunInput) ?? []) events.push(e);
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty('TYPESAFE_API_KEY');
    expect(seen[0]).not.toHaveProperty(KEY_ENV);
    expect(Object.values(seen[0] ?? {}).join('\n')).not.toContain(FAKE_KEY);
    expect(seen[0]?.['PATH']).toBe(env.PATH);
  });
});
