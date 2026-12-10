// Entry của engine-host bundle được thành ESM bằng esbuild (desktop: ADR-001), `better-sqlite3` external (ADR-005),
// và bản bundle chạy được thật (stdio headless) từ thư mục có khoảng trắng.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { tempHome } from './helpers.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = (name: string) => path.join(HERE, '..', 'src', 'entry', `${name}.ts`);
const STORE_PKG = path.join(HERE, '..', '..', 'adapters', 'store', 'package.json');

async function bundle(name: string, outDir: string): Promise<string> {
  const outfile = path.join(outDir, `${name}.mjs`);
  await build({
    entryPoints: [ENTRY(name)],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['better-sqlite3', 'electron'],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: 'silent',
  });
  return outfile;
}

/** Cho bundle thấy `better-sqlite3` (native) như khi desktop để nó trong node_modules của gói. */
function linkNative(outDir: string): void {
  const pkg = path.dirname(createRequire(STORE_PKG).resolve('better-sqlite3/package.json'));
  fs.mkdirSync(path.join(outDir, 'node_modules'), { recursive: true });
  fs.symlinkSync(fs.realpathSync(pkg), path.join(outDir, 'node_modules', 'better-sqlite3'), 'junction');
}

function runStdio(file: string, env: Record<string, string>, stdin: string): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
    child.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
    child.stdin.end(stdin);
  });
}

describe('engine-host bundle ESM', () => {
  it('M0: entry utility + stdio bundle được (ESM, better-sqlite3 external); bản stdio trả lời ping', async () => {
    const outDir = tempHome('aidev bundle ');
    const utility = await bundle('utility', outDir);
    const stdio = await bundle('stdio', outDir);
    for (const f of [utility, stdio]) {
      const code = fs.readFileSync(f, 'utf8');
      expect(code).toMatch(/from ["']better-sqlite3["']/);
      expect(code).not.toContain('function Database(filenameGiven');
    }
    linkNative(outDir);
    const home = path.join(tempHome(), 'dữ liệu aidev');
    const ping = '{"apiVersion":1,"id":"p","kind":"query","name":"ping","input":{}}\n';
    const res = await runStdio(stdio, { AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: 'ef'.repeat(32) }, ping);
    expect(res.err).not.toContain('ef'.repeat(32));
    expect(res.code).toBe(0);
    // NDJSON: trả lời ping + push ban đầu slots / approvals (02 §11) + push slots của scheduler; thứ tự tuỳ đợt flush
    const lines = res.out.trim().split('\n').map((l) => JSON.parse(l) as unknown);
    expect(lines).toContainEqual({ apiVersion: 1, id: 'p', ok: true, output: { pong: true, apiVersion: 1 } });
    const topics = lines.filter((l) => (l as { kind?: string }).kind === 'push').map((l) => (l as { topic: string }).topic);
    expect(new Set(topics)).toEqual(new Set(['slots', 'approvals']));
    expect(fs.existsSync(path.join(home, 'aidev.db'))).toBe(true);
    // ngoài utilityProcess thì entry utility từ chối chạy
    const bad = await runStdio(utility, {}, '');
    expect(bad.code).toBe(2);
  }, 60_000);
});
