import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDiagnosticsBundle, exportDiagnostics, scrubJson, scrubText } from '../src/diagnostics/index.ts';
import { kernelEnv, type KernelEnv } from './helpers/kernel-env.ts';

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

describe('kernel/diagnostics — gói chẩn đoán (F12 R12, 01 §11)', () => {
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

  it('F12 R12: không có thư mục log → gói vẫn tạo được; exportDiagnostics ghi ra thư mục mới, trả {path, bytes}', () => {
    env = kernelEnv();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev diag trống '));
    const o = { home: { root }, versions: {} };
    const files = buildDiagnosticsBundle(env.services, o);
    expect(files.map((f) => f.name)).toEqual(['manifest.json', 'settings.json', 'projects.json', 'sessions.json']);
    const target = path.join(root, 'nơi lưu');
    const out = exportDiagnostics(env.services, { targetDir: target }, o);
    expect(path.dirname(out.path)).toBe(target);
    const names = fs.readdirSync(out.path).sort();
    expect(names).toEqual(['manifest.json', 'projects.json', 'sessions.json', 'settings.json']);
    expect(out.bytes).toBe(names.reduce((n, f) => n + fs.statSync(path.join(out.path, f)).size, 0));
    expect(() => exportDiagnostics(env.services, { targetDir: target, includeTranscripts: true }, o)).toThrow(
      expect.objectContaining({ error: expect.objectContaining({ code: 'unsupported', reason: 'transcripts_not_supported' }) }),
    );
  });

  it('INV-12: che sâu JSON — khoá dạng secret mang chuỗi bị che, số đếm token giữ nguyên', () => {
    expect(scrubJson({ apiKey: 'abc', nested: [{ password: 'x', maxTokens: 5 }], note: `Bearer ${FAKE_GH}` }, [])).toEqual({
      apiKey: '[REDACTED]', nested: [{ password: '[REDACTED]', maxTokens: 5 }], note: 'Bearer [REDACTED]',
    });
    expect(scrubText('ngắn abc', ['abc'])).toBe('ngắn abc');
  });
});
