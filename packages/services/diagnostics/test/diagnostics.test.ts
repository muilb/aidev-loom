import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createSettingsStore } from '@aidev/service-settings';
import { kernelEnv, type KernelEnv, unzip } from '@aidev/kernel/testing';
import {
  buildDiagnosticsBundle, envFileValues, exportDiagnostics, registerDiagnosticsHandlers, scrubJson, scrubText, secretForms,
} from '../src/index.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

// Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
const FAKE_SK = ['sk', 'ant', 'api03', 'Q'.repeat(32)].join('-');
const FAKE_ENV_VALUE = ['plain', 'value', 'no', 'pattern', '1234'].join('_');
const FAKE_GH = ['ghp', 'A'.repeat(36)].join('_');

function home(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev diag '));
  fs.mkdirSync(path.join(root, 'logs'));
  for (let d = 1; d <= 9; d++) {
    const name = `engine-202612${String(d).padStart(2, '0')}.log`;
    fs.writeFileSync(path.join(root, 'logs', name), `{"level":"info","msg":"ngày ${d}"}\n`);
  }
  fs.writeFileSync(
    path.join(root, 'logs', 'engine-20261210.log'),
    [
      JSON.stringify({ level: 'error', msg: `provider lỗi key=${FAKE_SK}` }),
      JSON.stringify({ level: 'info', msg: `env ${FAKE_ENV_VALUE}`, auth: `Bearer ${FAKE_GH}` }),
      '',
    ].join('\n'),
  );
  fs.writeFileSync(path.join(root, 'logs', 'ghi-chú.txt'), 'không phải log engine');
  fs.writeFileSync(path.join(root, 'aidev.db'), 'không được đưa vào gói');
  return root;
}

describe('service-diagnostics — gói chẩn đoán (F12 R12, 01 §11)', () => {
  it('AC-12-17 (INV-12): key giả không có trong gói chẩn đoán — gói gồm manifest, cấu hình, log 7 ngày gần nhất; không còn secret, không có DB / transcript', () => {
    env = kernelEnv();
    const root = home();
    const files = buildDiagnosticsBundle(env.services, {
      home: { root },
      versions: { app: '0.1.0', engine: '0.1.0' },
      secretEnvKeys: ['ANTHROPIC_API_KEY'],
      env: { ANTHROPIC_API_KEY: FAKE_ENV_VALUE },
    });
    const names = files.map((f) => f.name);
    expect(names.slice(0, 4)).toEqual(['manifest.json', 'settings.json', 'projects.json', 'sessions.json']);
    expect(names.filter((n) => n.startsWith('logs/'))).toEqual([
      'logs/engine-20261204.log', 'logs/engine-20261205.log', 'logs/engine-20261206.log', 'logs/engine-20261207.log',
      'logs/engine-20261208.log', 'logs/engine-20261209.log', 'logs/engine-20261210.log',
    ]);
    const all = files.map((f) => f.text).join('\n');
    for (const secret of [FAKE_SK, FAKE_ENV_VALUE, FAKE_GH]) expect(all).not.toContain(secret);
    expect(all).toContain('[REDACTED]');
    expect(all).not.toContain('không được đưa vào gói');
    expect(JSON.parse(files[0]?.text ?? '{}')).toMatchObject({ versions: { app: '0.1.0' }, platform: { os: process.platform } });
    expect(JSON.parse(files[1]?.text ?? '{}')).toHaveProperty('security.readScope', 'worktree');
  });

  it('AC-12-39: token người dùng ghi trong cấu hình app (lệnh của guard) không nằm trong settings.json của gói', () => {
    env = kernelEnv();
    const guards = [{ name: 'goi-dich-vu', run: ['node', 'guard.mjs', `--header=Bearer ${FAKE_GH}`, FAKE_ENV_VALUE], mode: 'spawn' as const, timeout: 5, enabled: true }];
    createSettingsStore(env.services).update({ security: { guards } });
    const files = buildDiagnosticsBundle(env.services, { home: { root: home() }, env: { MY_SERVICE_TOKEN: FAKE_ENV_VALUE } });
    const text = files.find((f) => f.name === 'settings.json')?.text ?? '';
    expect(text).toContain('goi-dich-vu');
    for (const secret of [FAKE_GH, FAKE_ENV_VALUE]) for (const f of forms(secret)) expect(text).not.toContain(f);
  });

  it('AC-12-39 (B2 chạy thử Phase 1): gói có cả main-YYYYMMDD.log (main + stdout / stderr engine) lẫn engine-YYYYMMDD.log, lấy theo 7 ngày gần nhất; secret trong log main bị che', () => {
    env = kernelEnv();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev diag main '));
    fs.mkdirSync(path.join(root, 'logs'));
    const line = (event: string, data: Record<string, unknown>) => `${JSON.stringify({ t: 1, event, data })}\n`;
    // Chỉ có log main ở ngày 01–07, ngày 08 có cả hai, ngày 09–10 chỉ có log main (như bản chạy thật trên Windows).
    for (let d = 1; d <= 10; d++) {
      const day = `202612${String(d).padStart(2, '0')}`;
      fs.writeFileSync(path.join(root, 'logs', `main-${day}.log`), line('app:ready', { day }));
    }
    fs.writeFileSync(path.join(root, 'logs', 'engine-20261208.log'), '{"level":"info","msg":"engine ngày 8"}\n');
    fs.appendFileSync(path.join(root, 'logs', 'main-20261210.log'), line('engine:stderr', { text: `provider lỗi key=${FAKE_SK}` }));
    fs.writeFileSync(path.join(root, 'logs', 'audit-anchors.log'), '{"id":"x","hash":"h","ts":1}\n');
    fs.writeFileSync(path.join(root, 'logs', 'main-2026121.log'), 'tên sai ngày');
    const files = buildDiagnosticsBundle(env.services, { home: { root }, env: {} });
    expect(files.filter((f) => f.name.startsWith('logs/')).map((f) => f.name)).toEqual([
      'logs/main-20261204.log', 'logs/main-20261205.log', 'logs/main-20261206.log', 'logs/main-20261207.log',
      'logs/engine-20261208.log', 'logs/main-20261208.log', 'logs/main-20261209.log', 'logs/main-20261210.log',
    ]);
    const main10 = files.find((f) => f.name === 'logs/main-20261210.log')?.text ?? '';
    expect(main10).toContain('engine:stderr');
    expect(main10).not.toContain(FAKE_SK);
    expect(main10).toContain('[REDACTED]');
  });

  it('AC-12-39 (B2): secret có `"` / `\\` vẫn bị che trong log main JSON lines, kể cả khi stdout engine là một dòng JSON bị bọc lần nữa', () => {
    env = kernelEnv();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev diag escape '));
    fs.mkdirSync(path.join(root, 'logs'));
    const pw = ['p4ss', 'w"rd', '\\x9', 'end'].join('');
    const engineLine = JSON.stringify({ level: 'error', msg: `kết nối lỗi ${pw}` });
    fs.writeFileSync(
      path.join(root, 'logs', 'main-20261210.log'),
      [
        JSON.stringify({ t: 1, event: 'engine:stderr', data: { text: `lỗi ${pw}` } }),
        JSON.stringify({ t: 2, event: 'engine:stdout', data: { text: engineLine } }),
        '',
      ].join('\n'),
    );
    const files = buildDiagnosticsBundle(env.services, { home: { root }, env: { DB_PASSWORD: pw } });
    const log = files.find((f) => f.name === 'logs/main-20261210.log')?.text ?? '';
    expect(log).toContain('engine:stdout');
    expect(log).not.toContain('p4ss');
    expect(log).not.toContain('x9end');
    expect(log).toContain('[REDACTED]');
  });

  it('INV-12: che sâu JSON — khoá dạng secret mang chuỗi bị che, số đếm token giữ nguyên', () => {
    expect(scrubJson({ apiKey: 'abc', nested: [{ password: 'x', maxTokens: 5 }], note: `Bearer ${FAKE_GH}` }, [])).toEqual({
      apiKey: '[REDACTED]', nested: [{ password: '[REDACTED]', maxTokens: 5 }], note: 'Bearer [REDACTED]',
    });
    expect(scrubText('ngắn abc', ['abc'])).toBe('ngắn abc');
  });

  it('INV-12: đối số dòng lệnh mang bí mật bị che trong cấu hình và trong log, đối số thường giữ nguyên', () => {
    const args = ['-y', 'goi-mcp', '--token', 'abc', '--header', 'X-Custom: d e', '--max-tokens', '4096'];
    const want = ['-y', 'goi-mcp', '--token', '[REDACTED]', '--header', 'X-Custom: [REDACTED]', '--max-tokens', '4096'];
    expect(scrubJson({ mcp: { command: 'npx', args } }, [])).toEqual({ mcp: { command: 'npx', args: want } });
    expect(JSON.parse(scrubText(JSON.stringify({ msg: 'chạy', args }), []))).toEqual({ msg: 'chạy', args: want });
    expect(scrubText('npx goi-mcp --token abc --port 1', [])).toBe('npx goi-mcp --token [REDACTED] --port 1');
  });
});

// Secret thử nghiệm đã biết (AC-12-39), dựng lúc chạy.
const ENV_KEY = ['sk', 'test', 'Z'.repeat(28)].join('-');
const AUDIT_HEX = 'ab12'.repeat(16);
const DOTENV_PW = ['db', 'pass', 'w0rd', 'xyz'].join('-');
const CONFIG_TOKEN = ['tok', 'cfg', '9'.repeat(20)].join('_');
const SID = '01JF0000000000000000000009';
const STEP = '01JF0000000000000000000010';

function forms(v: string): string[] {
  const b = Buffer.from(v, 'utf8');
  const out = [v, b.toString('hex'), b.toString('base64').replace(/=+$/, '')];
  if (/^[0-9a-f]+$/.test(v)) out.push(Buffer.from(v, 'hex').toString('base64').replace(/=+$/, ''));
  return out;
}

function ac39Fixture() {
  env = kernelEnv();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev diag 39 '));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev dự án '));
  fs.writeFileSync(path.join(project, '.env'), `# cấu hình\nexport DB_PASSWORD="${DOTENV_PW}"\nPORT=3000\n`);
  fs.writeFileSync(path.join(project, 'index.ts'), 'export const SOURCE_MARKER_42 = 1;\n');
  env.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run('01JF0000000000000000000001', 'web', project);
  env.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1)").run();
  env.db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES (?, 1, 'h', 't', '{}', 'done', 1, 1)").run(SID);
  fs.mkdirSync(path.join(root, 'logs'));
  const enc = (v: string) => Buffer.from(v, 'utf8');
  fs.writeFileSync(
    path.join(root, 'logs', 'engine-20261210.log'),
    [
      JSON.stringify({ level: 'info', msg: `gọi provider với ${ENV_KEY}`, hex: enc(ENV_KEY).toString('hex'), b64: enc(ENV_KEY).toString('base64') }),
      JSON.stringify({ level: 'info', msg: 'audit', key: AUDIT_HEX, raw64: Buffer.from(AUDIT_HEX, 'hex').toString('base64') }),
      JSON.stringify({ level: 'debug', config: { providers: { x: { accessToken: CONFIG_TOKEN } }, note: `cfg ${CONFIG_TOKEN}` } }),
      `env file đọc được: ${DOTENV_PW} / ${enc(DOTENV_PW).toString('base64url')}`,
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(root, 'logs', 'main-20261210.log'),
    [
      JSON.stringify({ t: 5, event: 'engine:stderr', data: { text: `lỗi SDK: ${ENV_KEY} ${enc(DOTENV_PW).toString('hex')}` } }),
      JSON.stringify({ t: 6, event: 'engine:stdout', data: { text: `token ${CONFIG_TOKEN}, khoá ${AUDIT_HEX}` } }),
      '',
    ].join('\n'),
  );
  // Danh sách model đã nhớ có dấu tài khoản: không vào gói (F12 R6, T-16-62).
  fs.writeFileSync(path.join(root, 'model-lists.json'), JSON.stringify({ salt: 'x', items: { claude: { account: 'dau-tai-khoan' } } }));
  fs.writeFileSync(path.join(root, 'gh-login.json'), JSON.stringify({ salt: 'x', account: 'dau-tai-khoan', login: 'ten-gh' }));
  const tdir = path.join(root, 'sessions', SID, 'transcript');
  fs.mkdirSync(tdir, { recursive: true });
  fs.writeFileSync(
    path.join(tdir, `${STEP}-1.jsonl`),
    `${JSON.stringify({ ts: 1, item: { kind: 'text', text: `agent thấy ${DOTENV_PW} và ${enc(AUDIT_HEX).toString('hex').toUpperCase()}` } })}\n`,
  );
  const o = {
    home: { root },
    versions: { app: '0.1.0' },
    secretEnvKeys: ['ANTHROPIC_API_KEY'],
    env: { ANTHROPIC_API_KEY: ENV_KEY, AIDEV_AUDIT_KEY_HEX: AUDIT_HEX, MY_SERVICE_TOKEN: CONFIG_TOKEN, PATH: 'C:/Windows' },
  };
  return { root, project, o };
}

describe('service-diagnostics — diagnostics.export dạng zip (01 §11, F12 R12)', () => {
  it('AC-12-39: có và không có transcript → zip không chứa secret đã biết (nguyên văn, hex, base64), không có .env / mã nguồn', () => {
    const { root, o } = ac39Fixture();
    const targets = [fs.mkdtempSync(path.join(os.tmpdir(), 'aidev nơi lưu ')), fs.mkdtempSync(path.join(os.tmpdir(), 'aidev nơi lưu '))];
    for (const includeTranscripts of [false, true]) {
      const target = targets[includeTranscripts ? 1 : 0] ?? '';
      const out = exportDiagnostics(env.services, { targetDir: target, includeTranscripts }, o);
      expect(path.dirname(out.path)).toBe(target);
      expect(path.basename(out.path)).toMatch(/^aidev-diagnostics-.+\.zip$/);
      const raw = fs.readFileSync(out.path);
      expect(out.bytes).toBe(raw.length);
      const files = unzip(raw);
      const names = [...files.keys()];
      expect(names).toContain('logs/engine-20261210.log');
      expect(names).toContain('logs/main-20261210.log');
      expect(names.some((n) => n.startsWith('transcripts/'))).toBe(includeTranscripts);
      expect(names.some((n) => /(^|\/)\.env/.test(n) || n.endsWith('.ts') || n.endsWith('.db') || n.includes('model-lists') || n.includes('gh-login'))).toBe(false);
      // Quét cả byte zip thô lẫn nội dung đã giải nén.
      const text = [...files.values()].map((b) => b.toString('utf8')).join('\n');
      expect(text).not.toContain('dau-tai-khoan');
      for (const s of [ENV_KEY, AUDIT_HEX, DOTENV_PW, CONFIG_TOKEN]) {
        for (const f of forms(s)) {
          expect(text, 'giải nén').not.toContain(f);
          expect(text.toLowerCase(), 'không phân biệt hoa thường').not.toContain(f.toLowerCase());
          expect(raw.includes(Buffer.from(f)), 'zip thô').toBe(false);
        }
      }
      expect(text).not.toContain('SOURCE_MARKER_42');
      expect(text).toContain('[REDACTED]');
      if (includeTranscripts) expect(files.get(`transcripts/${SID}/${STEP}-1.jsonl`)?.toString('utf8')).toContain('agent thấy [REDACTED]');
      expect(JSON.parse(files.get('manifest.json')?.toString('utf8') ?? '{}')).toMatchObject({ includeTranscripts });
    }
    expect(targets).not.toContain(root);
  });

  it('F13 R9 (T-13-02): transcript đã nén .jsonl.gz vào gói ở dạng giải nén, tên .jsonl, vẫn che secret (INV-12)', () => {
    const { root, o } = ac39Fixture();
    const tdir = path.join(root, 'sessions', SID, 'transcript');
    const line = `${JSON.stringify({ ts: 2, item: { kind: 'text', text: `lượt nén thấy ${ENV_KEY}` } })}\n`;
    fs.writeFileSync(path.join(tdir, `${STEP}-2.jsonl.gz`), zlib.gzipSync(Buffer.from(line.repeat(3), 'utf8')));
    const files = new Map(buildDiagnosticsBundle(env.services, o, true).map((f) => [f.name, f.text]));
    const text = files.get(`transcripts/${SID}/${STEP}-2.jsonl`) ?? '';
    expect(text.split('\n').filter(Boolean)).toHaveLength(3);
    expect(text).toContain('lượt nén thấy [REDACTED]');
    expect(text).not.toContain(ENV_KEY);
    expect([...files.keys()].some((n) => n.endsWith('.gz'))).toBe(false);
  });

  it('F12 R12: handler diagnostics.export — thư mục không có / không phải thư mục / đường dẫn tương đối → invalid_input', async () => {
    const { root, o } = ac39Fixture();
    registerDiagnosticsHandlers(env.router, o);
    const out = await env.call('diagnostics.export', { targetDir: root });
    expect(fs.existsSync(out.path)).toBe(true);
    for (const targetDir of [path.join(root, 'không có'), path.join(root, 'logs', 'engine-20261210.log'), 'tương đối']) {
      expect(await env.callError('diagnostics.export', { targetDir })).toMatchObject({ code: 'invalid_input', reason: 'target_not_writable' });
    }
  });

  it('F12 R12: không có home / log → gói vẫn tạo được với manifest + cấu hình', () => {
    env = kernelEnv();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev diag trống '));
    const out = exportDiagnostics(env.services, { targetDir: target }, { env: {} });
    expect([...unzip(fs.readFileSync(out.path)).keys()]).toEqual(['manifest.json', 'settings.json', 'projects.json', 'sessions.json']);
  });

  it('INV-12: đọc giá trị .env (export, nháy, comment); dạng mã hoá gồm hex hoa / thường, base64, base64url, byte thô của khoá hex', () => {
    expect(envFileValues('# x\nexport A="1 2"\nB=\'q\'\nC=v # chú thích\nbad line\n')).toEqual(['1 2', 'q', 'v']);
    const f = secretForms(AUDIT_HEX);
    expect(f).toContain(Buffer.from(AUDIT_HEX, 'hex').toString('base64'));
    expect(f).toContain(Buffer.from(AUDIT_HEX).toString('hex').toUpperCase());
    expect(f).toContain(Buffer.from(AUDIT_HEX).toString('base64url'));
  });
});
