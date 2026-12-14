// Nối dây `diagnostics.export` (F12 R12, AC-12-39): engine-host truyền `<aidevHome>`, phiên bản, khoá env của provider.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { API_VERSION, type AuditKeyring, EngineInitSchema } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unzip } from '../../kernel/test/helpers/unzip.ts';
import { diagnosticsOptions, echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const SECRET = 'diagvalue' + 'Q7w'.repeat(12);
const LATE_SECRET = 'late-' + 'Z9x'.repeat(12);

const engines: Engine[] = [];
afterEach(() => {
  engines.splice(0).forEach((e) => e.close());
  vi.unstubAllEnvs();
});

function keyed(id: string, envKeys: string[]) {
  return createFakeProvider({ id, script: echoScript, manifest: { auth: { methods: ['env-key'], envKeys, loginHintKey: `provider.${id}.loginHint` } } });
}

function logLine(home: string, text: string): void {
  fs.mkdirSync(path.join(home, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(home, 'logs', 'engine-20261210.log'), text);
}

describe('engine-host nối dây diagnostics.export (AC-12-39)', () => {
  it('AC-12-39: gói zip có log thật (main-*.log và engine-*.log) của <aidevHome> (không phải AIDEV_HOME của tiến trình), phiên bản app / engine / node; giá trị khoá env của provider bị che', async () => {
    const home = tempHome();
    const other = tempHome('aidev home khác ');
    logLine(home, `khởi động engine; giá trị ${SECRET}\nlỗi thật ở đây\n`);
    logLine(other, 'log của thư mục khác\n');
    vi.stubEnv('AIDEV_HOME', other);
    vi.stubEnv('AIDEV_DIAG_KEY', SECRET);
    vi.stubEnv('AIDEV_DIAG_LATE_KEY', LATE_SECRET);
    const providers = createProviderRegistry();
    providers.register(keyed('keyed', ['AIDEV_DIAG_KEY']));
    const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, appVersion: '1.2.3' });
    engines.push(engine);
    // Provider đăng ký sau khi engine đã chạy vẫn được che (danh sách khoá đọc lúc xuất).
    providers.register(keyed('late', ['AIDEV_DIAG_LATE_KEY']));
    fs.appendFileSync(path.join(home, 'logs', 'engine-20261210.log'), `provider sau: ${LATE_SECRET}\n`);
    // Log main thật (apps/desktop `mainLogFile`): stdout / stderr của engine nằm ở đây (B2 chạy thử Phase 1).
    fs.writeFileSync(path.join(home, 'logs', 'main-20261210.log'), `${JSON.stringify({ t: 1, event: 'engine:stderr', data: { text: `lỗi main ${SECRET}` } })}\n`);

    const target = tempHome('aidev xuất chẩn đoán ');
    const res = (await engine.dispatch({ apiVersion: 1, id: 'd1', kind: 'command', name: 'diagnostics.export', input: { targetDir: target } } as never)) as {
      ok: boolean; output: { path: string; bytes: number };
    };
    expect(res.ok).toBe(true);
    expect(path.dirname(res.output.path)).toBe(target);
    const zip = fs.readFileSync(res.output.path);
    expect(zip.length).toBe(res.output.bytes);
    const files = unzip(zip);
    const log = files.get('logs/engine-20261210.log')?.toString('utf8') ?? '';
    expect(log).toContain('lỗi thật ở đây');
    expect(log).not.toContain('log của thư mục khác');
    const mainLog = files.get('logs/main-20261210.log')?.toString('utf8') ?? '';
    expect(mainLog).toContain('engine:stderr');
    const all = [...files.values()].map((b) => b.toString('utf8')).join('\n');
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(LATE_SECRET);
    const manifest = JSON.parse(files.get('manifest.json')?.toString('utf8') ?? '{}') as { versions: Record<string, string> };
    expect(manifest.versions).toMatchObject({ app: '1.2.3', engineApi: String(API_VERSION), node: process.versions.node });
  });

  it('diagnosticsOptions: secretEnvKeys = hợp envKeys mọi provider (không trùng); thiếu appVersion → unknown; init nhận appVersion tuỳ chọn', () => {
    const providers = createProviderRegistry();
    providers.register(keyed('prov-a', ['K_B', 'K_A']));
    providers.register(keyed('prov-b', ['K_A', 'K_C']));
    const o = diagnosticsOptions('C:\\Users\\Mùi\\aidev home', undefined, providers);
    expect(o.home).toEqual({ root: 'C:\\Users\\Mùi\\aidev home' });
    expect(o.secretEnvKeys).toEqual(['K_A', 'K_B', 'K_C']);
    expect(o.versions?.['app']).toBe('unknown');
    const init = { type: 'init', aidevHome: 'C:\\h', isPackaged: false, resourcesPath: '', forkedAt: 0, keyring: null };
    expect(EngineInitSchema.safeParse(init).success).toBe(true);
    expect(EngineInitSchema.safeParse({ ...init, appVersion: '0.1.0' }).success).toBe(true);
    expect(EngineInitSchema.safeParse({ ...init, appVersion: '' }).success).toBe(false);
  });
});
