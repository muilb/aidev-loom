// M1 (README Phase 1): chat chạy headless qua `aidev-cli` với provider giả — engine thật (catalog YAML built-in,
// settings, resolveAgent, scheduler, runner), `AIDEV_HOME` riêng, khoá audit từ env. Không cần tài khoản Claude.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT_OK, runCli, startCliEngine } from '../src/index.ts';

const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main.ts');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** `AIDEV_HOME` riêng (có khoảng trắng) + khoá audit ngẫu nhiên sinh lúc chạy. */
function cliEnv(): Record<string, string> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev cli e2e '));
  dirs.push(home);
  return { AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') };
}

function runMain(args: string[], env: Record<string, string>): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
    child.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

describe('aidev-cli — M1: chat headless với provider giả', () => {
  it('M1, AC-02-08: `aidev-cli run chat --request … --fake-agent` (tiến trình thật) chạy hết một lượt → in câu trả lời, session waiting(input), mã 0', async () => {
    const r = await runMain(['run', 'chat', '--request', 'xin chào M1', '--fake-agent'], cliEnv());
    expect(r.err).not.toMatch(/"error"/);
    expect(r.code).toBe(EXIT_OK);
    expect(r.out.trim()).toBe('fake: xin chào M1');
    expect(JSON.parse(r.err.trim().split('\n').at(-1) ?? '{}')).toMatchObject({ state: 'waiting', waitingFor: 'input' });
  }, 60_000);

  it('--fake-agent: registry chỉ có provider giả, mọi vai trò resolve sang fake (không bao giờ chạm Claude thật)', async () => {
    const cli = await startCliEngine({ env: cliEnv(), fakeAgent: true });
    try {
      const status = await cli.api.call('providers.status', {});
      expect(JSON.stringify(status)).not.toContain('"claude"');
      expect(JSON.stringify(status)).toContain('"fake"');
      const out: string[] = [];
      const code = await runCli(['run', 'chat', '--request', 'lượt hai'], cli.api, { out: (l) => out.push(l), err: () => {} });
      expect(code).toBe(EXIT_OK);
      expect(out).toEqual(['fake: lượt hai']);
    } finally {
      await cli.close();
    }
  }, 60_000);
});
