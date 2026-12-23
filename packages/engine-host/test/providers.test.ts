// T-04-16: registry provider của engine-host — `provider-claude` (claude.exe theo ADR-001), `provider-fake` chỉ ở bản
// E2E / chạy từ mã nguồn; bản phát hành (define `__AIDEV_E2E__ = false`) không chứa nhánh fake (README Phase 1 §8 Q6).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentEvent, AgentRunInput } from '@aidev/contracts';
import type { ClaudeQueryFn } from '@aidev/provider-claude';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { CLAUDE_CONFIG_SUBDIR, CLAUDE_EXE_PACKAGED, claudeExecutable, CODEX_EXE_PACKAGED, codexExecutable, createProviders } from '../src/providers.ts';
import { tempHome } from './helpers.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src', 'providers.ts');
const RES = path.join('C:', 'Program Files', 'aidev', 'resources');

/** Chuỗi chỉ có trong provider-fake: bản phát hành không được chứa chuỗi nào. */
const FAKE_MARKERS = ['createFakeProvider', 'fake-large', 'scriptFromTranscript', 'provider-fake'];

/** Bundle như desktop `build/bundle.ts` (define + minifySyntax + treeShaking); SDK để ngoài cho nhanh. */
async function bundleProviders(e2e: boolean): Promise<string> {
  const outfile = path.join(tempHome('aidev providers '), `providers-${e2e ? 'e2e' : 'release'}.mjs`);
  await build({
    entryPoints: [SRC], outfile, bundle: true, platform: 'node', target: 'node22', format: 'esm',
    external: ['@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk', 'electron', 'better-sqlite3'],
    define: { __AIDEV_E2E__: e2e ? 'true' : 'false' }, minifySyntax: true, treeShaking: true, logLevel: 'silent',
  });
  return fs.readFileSync(outfile, 'utf8');
}

async function collect(it: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe('engine-host — createProviders (T-04-16)', () => {
  it('AC-06-10: bản thường có provider claude + codex (T-06-30); e2e (chạy từ mã nguồn) thêm provider fake, chạy được một lượt', async () => {
    const plain = await createProviders({ e2e: false, resourcesPath: RES, isPackaged: false });
    expect(plain.manifests().map((m) => m.id)).toEqual(['claude', 'codex']);
    const e2e = await createProviders({ e2e: true, resourcesPath: RES, isPackaged: false });
    expect(e2e.manifests().map((m) => m.id)).toEqual(['claude', 'codex', 'fake']);
    const fake = e2e.get('fake');
    const input = { prompt: 'xin chào', signal: new AbortController().signal, limits: { maxTurns: 5, timeoutMin: 1 } } as unknown as AgentRunInput;
    const events = await collect(fake?.run(input) ?? (async function* () {})());
    expect(events.at(-1)).toMatchObject({ type: 'done', finalText: 'fake: xin chào' });
  });

  it('T-06-47 (F06 R17): có aidevHome → provider-claude chạy CLI với CLAUDE_CONFIG_DIR = <AIDEV_HOME>/claude; chưa đăng nhập thì status báo thư mục đã tìm', async () => {
    const aidevHome = tempHome('aidev cfg ');
    const home = path.join(aidevHome, 'fake-user-home');
    const seen: Record<string, string | undefined>[] = [];
    const query: ClaudeQueryFn = ({ options }) => {
      seen.push(options?.env ?? {});
      return {
        close: () => undefined,
        async *[Symbol.asyncIterator]() {
          yield { type: 'result', subtype: 'success', is_error: false, result: 'OK', session_id: 's', uuid: 'u', usage: { input_tokens: 1, output_tokens: 1 }, errors: [] } as never;
        },
      };
    };
    const reg = await createProviders({ e2e: false, resourcesPath: RES, isPackaged: false, aidevHome, claude: { query, env: { PATH: 'x' }, homeDir: home } });
    const claude = reg.get('claude');
    const input = { cwd: aidevHome, prompt: 'x', model: 'haiku', profile: 'read-only', signal: new AbortController().signal, limits: { maxTurns: 2, timeoutMin: 1 } } as unknown as AgentRunInput;
    const events = await collect(claude?.run(input) ?? (async function* () {})());
    expect(events.at(-1)).toMatchObject({ type: 'done' });
    const configDir = path.join(aidevHome, CLAUDE_CONFIG_SUBDIR);
    expect(seen.at(-1)).toMatchObject({ CLAUDE_CONFIG_DIR: configDir, CLAUDE_SECURESTORAGE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' });
    expect(fs.statSync(configDir).isDirectory()).toBe(true);
    expect(await claude?.authStatus()).toEqual({ state: 'missing', detail: path.join(home, '.claude') });
    // Không truyền aidevHome (test cũ, công cụ ngoài engine) → không đặt biến nào.
    const plain = await createProviders({ e2e: false, resourcesPath: RES, isPackaged: false, claude: { query, env: { PATH: 'x' }, homeDir: home } });
    await collect(plain.get('claude')?.run(input) ?? (async function* () {})());
    expect(seen.at(-1)).not.toHaveProperty('CLAUDE_CONFIG_DIR');
  });

  it('ADR-001: claude.exe — đóng gói ở <resources>/app.asar.unpacked/out/vendor/claude; dev resolve qua provider-claude', () => {
    expect(claudeExecutable({ isPackaged: true, resourcesPath: RES })).toBe(path.join(RES, ...CLAUDE_EXE_PACKAGED));
    const dev = claudeExecutable({ isPackaged: false, resourcesPath: RES });
    if (process.platform === 'win32' && process.arch === 'x64') {
      expect(dev).toMatch(/claude-agent-sdk-win32-x64[\\/]claude\.exe$/);
      expect(fs.existsSync(dev ?? '')).toBe(true);
    }
  });

  it('ADR-001 (T-06-30): codex.exe — đóng gói ở <resources>/app.asar.unpacked/out/vendor/codex/<triple>/bin; dev resolve qua @openai/codex-sdk', () => {
    expect(codexExecutable({ isPackaged: true, resourcesPath: RES })).toBe(path.join(RES, ...CODEX_EXE_PACKAGED));
    expect(CODEX_EXE_PACKAGED.join('/')).toBe('app.asar.unpacked/out/vendor/codex/x86_64-pc-windows-msvc/bin/codex.exe');
    const dev = codexExecutable({ isPackaged: false, resourcesPath: RES });
    if (process.platform === 'win32' && process.arch === 'x64') {
      expect(dev).toMatch(/[\\/]vendor[\\/]x86_64-pc-windows-msvc[\\/]bin[\\/]codex\.exe$/);
      expect(fs.existsSync(dev ?? '')).toBe(true);
    }
  });

  it('Q6: bundle phát hành (__AIDEV_E2E__ = false) không chứa provider-fake; bundle E2E có', async () => {
    const release = await bundleProviders(false);
    for (const m of FAKE_MARKERS) expect(release, m).not.toContain(m);
    expect(release).not.toContain('__AIDEV_E2E__');
    expect(release).toContain('createClaudeProvider');
    expect(release).toContain('createCodexProvider');
    const e2e = await bundleProviders(true);
    expect(e2e).toContain('createFakeProvider');
  }, 60_000);
});
