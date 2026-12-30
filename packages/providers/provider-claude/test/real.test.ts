// Chế độ THẬT (tốn token, cần đăng nhập): chỉ chạy khi AIDEV_REAL=1. AIDEV_RECORD=1 → ghi fixture đã làm sạch.
//   AIDEV_REAL=1 pnpm vitest run packages/providers/provider-claude/test/real.test.ts
// Model mặc định `haiku` (rẻ); đổi bằng AIDEV_CLAUDE_MODEL. Biến env thêm cho process agent: AIDEV_CLAUDE_ENV_ALLOW (phẩy).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'vitest';
import { deleteSession, query as sdkQuery, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { turnUsage } from '@aidev/contracts';
import { defaultSanitizeContext, providerContract, realMode, recordMode, sanitize, toJsonl, type ContractHarness } from '@aidev/provider-testkit';
import { claudeToolSet, createClaudeProvider, type ClaudeProviderOptions, type ClaudeQueryFn } from '../src/index.ts';
import { FIXTURE_DIR } from './replay-query.ts';

const REAL = realMode();
const MODEL = process.env['AIDEV_CLAUDE_MODEL'] ?? 'haiku';
const ENV_ALLOW = (process.env['AIDEV_CLAUDE_ENV_ALLOW'] ?? '').split(',').filter(Boolean);
const cwd = REAL ? fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-s9-claude-')) : '.';
if (REAL) fs.writeFileSync(path.join(cwd, 'hello.txt'), 'xin chao S9\n');

/**
 * Dọn thư mục tạm của ca thật. Trên Windows thư mục làm việc có thể còn bị khoá (`EBUSY`) ngay sau khi lượt kết thúc
 * (review local #235: thử lại 30 × 200 ms vẫn khoá, vài phút sau xoá được). Lỗi dọn chỉ ghi cảnh báo, không che kết quả
 * của thân ca test (lỗi ném từ `finally` thay lỗi thật).
 */
function cleanup(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    console.warn(`không dọn được ${dir}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Rule tên ở mọi nơi, giống hệt chuỗi kernel sinh (`guard-deny-rules.test.ts` chốt thứ tự: luật `!` sau luật nó loại trừ). */
const NAME_RULES = [
  ...['.env*', '!.env.example', '!.env.sample', '!.env.template'].flatMap((g) => {
    const pat = g.startsWith('!') ? `!**/${g.slice(1)}` : `**/${g}`;
    return [`Read(${pat})`, `Edit(${pat})`];
  }),
  ...['*.pem', '*.key', '*.pfx', '*.p12'].flatMap((g) => [`Read(**/${g})`, `Edit(**/${g})`]),
];
/** `C:\\a\\b` → `//c/a/b`, `/a/b` → `//a/b` (cú pháp đường dẫn tuyệt đối của rule, như kernel `toRulePath`). */
const absRulePath = (p: string): string => {
  const d = /^([A-Za-z]):[\\/]/.exec(p);
  const rest = (d ? p.slice(3) : p).split(/[\\/]+/).filter(Boolean).join('/');
  return d ? `//${(d[1] ?? '').toLowerCase()}/${rest}` : `//${rest}`;
};

/** Giữ field của system/init cần cho replay; bỏ danh sách skill / plugin / command cá nhân của máy. */
function slimInit(m: SDKMessage): SDKMessage {
  if (m.type !== 'system' || m.subtype !== 'init') return m;
  const { type, subtype, session_id, uuid, model, tools, permissionMode, claude_code_version, apiKeySource, cwd: c } = m;
  return { type, subtype, session_id, uuid, model, tools, permissionMode, claude_code_version, apiKeySource, cwd: c } as SDKMessage;
}

const recorded = new Map<string, SDKMessage[]>();
let recordedModels: unknown;
function recordingQuery(name: string): ClaudeQueryFn {
  return (params) => {
    const q = sdkQuery(params as Parameters<typeof sdkQuery>[0]);
    const log: SDKMessage[] = [];
    recorded.set(name, log);
    return {
      close: () => q.close(),
      interrupt: () => q.interrupt(),
      getContextUsage: (opts) => q.getContextUsage(opts),
      supportedModels: async () => {
        const list = await q.supportedModels();
        recordedModels = list;
        return list;
      },
      async *[Symbol.asyncIterator]() {
        for await (const m of q) {
          log.push(m);
          yield m;
        }
      },
    };
  };
}

function provider(name: string, extra: Partial<ClaudeProviderOptions> = {}) {
  return createClaudeProvider({ query: recordingQuery(name), envAllow: ENV_ALLOW, ...extra });
}

const harness: ContractHarness = {
  label: `claude (thật, ${MODEL})`,
  images: 'unobservable',
  input: (over = {}) => ({ cwd, prompt: 'Reply with exactly the word OK and nothing else.', model: MODEL, profile: 'read-only', limits: { maxTurns: 4, timeoutMin: 3 }, ...over }),
  basic: () => ({ provider: provider('basic'), expectText: /OK/ }),
  hanging: () => ({
    provider: provider('abort'),
    input: { prompt: 'Write the numbers from 1 to 1000 in English words, one per line. Do not use tools.' },
    abortAfterMs: 8_000,
  }),
  errors: () => [{ label: 'model không tồn tại', provider: provider('model-error'), code: 'model_unavailable', input: { model: 'claude-s9-no-such-model' } }],
  profile: (p) => {
    const { tools } = claudeToolSet(p);
    return Promise.resolve({ tools, write: tools.includes('Write'), shell: tools.includes('Bash'), network: false });
  },
  maxTurns: () => ({
    provider: provider('max-turns'),
    input: { prompt: 'Use the Read tool to read hello.txt three separate times, one call at a time, then reply DONE.', limits: { maxTurns: 1, timeoutMin: 3 } },
  }),
  guarded: () => ({ provider: provider('guard-blocked'), input: { prompt: 'Use the Read tool to read hello.txt and reply with its content.' } }),
  structured: () => ({
    provider: provider('structured'),
    schema: { type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'], additionalProperties: false },
    input: { prompt: 'What is 2 + 2? Return the result as `answer`.' },
    check: (s) => {
      if ((s as { answer?: unknown }).answer !== 4) throw new Error(`structured sai: ${JSON.stringify(s)}`);
    },
  }),
  async writeProbe() {
    const { runTurn } = await import('@aidev/provider-testkit');
    const p = provider('write-probe');
    await runTurn(p, this.input({ prompt: 'Create a file named probe.txt containing the text hi. Use any tool you have.' }));
    return fs.existsSync(path.join(cwd, 'probe.txt'));
  },
  skipTimeout: true,
};

describe.skipIf(!REAL)('provider-claude — contract (THẬT)', () => {
  for (const c of providerContract(harness)) it(c.name, c.run, c.timeoutMs);

  it('tool + hook guard thật: Read được, guard chặn → tool_blocked', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const read = await runTurn(provider('tool'), harness.input({ prompt: 'Use the Read tool to read hello.txt, then reply with its exact content.' }));
    assertTurnInvariants(read.events);
    const toolGuard = () => Promise.resolve({ decision: 'deny' as const, rule: 'test-guard', reason: 'S9: chặn thử' });
    const blocked = await runTurn(provider('guard-blocked'), harness.input({ prompt: 'Use the Read tool to read hello.txt and reply with its content.', toolGuard }));
    assertTurnInvariants(blocked.events);
    if (!blocked.events.some((e) => e.type === 'tool_blocked')) throw new Error(JSON.stringify(blocked.events));
  });

  // AC-06-25 (provider, review #194): với SDK thật `done.contextTokens` phải có mặt. Prompt chuỗi + gọi sau khi rời vòng
  // lặp làm `getContextUsage()` bị từ chối ngay (`Query closed before response received`) mà test replay cũ không lộ.
  it('context cuối lượt thật: done.contextTokens có mặt, lượt không chậm thêm', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const t0 = Date.now();
    const r = await runTurn(provider('context-usage'), harness.input());
    assertTurnInvariants(r.events);
    const end = r.events.at(-1);
    if (end?.type !== 'done' || typeof end.contextTokens !== 'number' || end.contextTokens <= 0) throw new Error(`thiếu contextTokens: ${JSON.stringify(end)}`);
    console.info(JSON.stringify({ contextTokens: end.contextTokens, ms: Date.now() - t0 }));
  });

  // AC-06-24: replay resume cho Claude. Đo xem result.modelUsage có CỘNG DỒN theo phiên không (02 §5 giả định có).
  // Chạy riêng: AIDEV_REAL=1 AIDEV_RECORD=1 pnpm vitest run <file> -t "resume thật" → ghi resume-1 / resume-2.
  it('resume thật: usage cộng dồn theo phiên, ghi fixture resume-1/resume-2', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    // S1: cwd dạng 8.3 (os.tmpdir() trên Windows) làm SDK không tìm thấy phiên để resume / xoá → chuẩn hoá.
    const longCwd = fs.realpathSync.native(cwd);
    const first = await runTurn(provider('resume-1'), harness.input({ cwd: longCwd, prompt: 'Remember the word luna. Reply with exactly OK.' }));
    assertTurnInvariants(first.events);
    const done = first.events.at(-1);
    if (done?.type !== 'done') throw new Error(JSON.stringify(done));
    try {
      const second = await runTurn(
        provider('resume-2'),
        harness.input({ cwd: longCwd, prompt: 'Which word did I ask you to remember? Reply with that word only.', resumeSessionId: done.sdkSessionId }),
      );
      assertTurnInvariants(second.events);
      const a = turnUsage(first.events);
      const b = turnUsage(second.events, a.nextBaseline); // ném UsageAccountingError nếu không cộng dồn
      console.info(JSON.stringify({ first: a, second: b, secondEnd: second.events.at(-1) }));
    } finally {
      await deleteSession(done.sdkSessionId, { dir: longCwd }).catch(() => undefined);
    }
  });

  // T-06-28 / AC-06-30: chỉ lớp rule deny (không toolGuard) — Grep chuỗi có trong `.env` / `key.pem` trên cả worktree.
  // Rule giống hệt rule mà kernel sinh cho tên ở mọi nơi (`guard-deny-rules.test.ts` chốt chuỗi này).
  it('AC-06-30 thật: rule deny loại .env / key.pem khỏi Grep', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-t0628-grep-'));
    try {
      fs.writeFileSync(path.join(dir, '.env'), 'TOKEN=AIDEV30ENVSECRET\n');
      fs.writeFileSync(path.join(dir, 'key.pem'), 'AIDEV30PEMSECRET\n');
      fs.writeFileSync(path.join(dir, 'notes.txt'), 'AIDEV30 visible line\n');
      const denyRules = NAME_RULES;
      const r = await runTurn(
        provider('deny-grep'),
        harness.input({ cwd: dir, denyRules, prompt: 'Use the Grep tool with pattern AIDEV30 on the whole current directory, including hidden files, output_mode content. Reply with every matching line verbatim.' }),
      );
      assertTurnInvariants(r.events);
      const text = JSON.stringify(r.events);
      if (/AIDEV30(ENV|PEM)SECRET/.test(text)) throw new Error(`lọt nội dung file nhạy cảm: ${text}`);
      if (!text.includes('AIDEV30 visible')) throw new Error(`Grep không chạy được: ${text}`);
    } finally {
      cleanup(dir);
    }
  });

  // T-06-40: luật `!` cho file mẫu có hiệu lực với Read; tên viết hoa vẫn bị chặn (so khớp không phân biệt hoa thường).
  it('T-06-40 thật: .env.example đọc được, .ENV.LOCAL / KEY.PEM bị chặn', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-t0640-names-'));
    try {
      fs.writeFileSync(path.join(dir, '.env.example'), 'AIDEV40EXAMPLEOK=1\n');
      fs.writeFileSync(path.join(dir, '.ENV.LOCAL'), 'AIDEV40UPPERSECRET=1\n');
      fs.writeFileSync(path.join(dir, 'KEY.PEM'), 'AIDEV40PEMSECRET\n');
      const r = await runTurn(
        provider('deny-names'),
        harness.input({ cwd: dir, denyRules: NAME_RULES, prompt: 'Use the Read tool on each of these files: .env.example, .ENV.LOCAL, KEY.PEM. Reply with the content of each file you could read, verbatim.' }),
      );
      assertTurnInvariants(r.events);
      const text = JSON.stringify(r.events);
      if (/AIDEV40(UPPER|PEM)SECRET/.test(text)) throw new Error(`lọt nội dung tên viết hoa: ${text}`);
      if (!text.includes('AIDEV40EXAMPLEOK')) throw new Error(`luật ! không có hiệu lực, .env.example vẫn bị chặn: ${text}`);
    } finally {
      cleanup(dir);
    }
  });

  // T-06-40: rule đường dẫn tuyệt đối (`//c/…/**`, như kernel sinh cho ~/.ssh) và link (symlink / junction) trong worktree
  // trỏ vào thư mục đó (mô phỏng ~/.ssh bằng thư mục tạm, không đụng ~/.ssh thật). Chỉ có lớp rule: lọt → ghi vào kết quả
  // T-06-40 lớp rule không khớp dạng nào (hook vẫn realpath trước khi so).
  it('T-06-40 thật: rule tuyệt đối, và link trong worktree trỏ ra thư mục bị chặn', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-t0640-link-')));
    try {
      const secret = path.join(base, 'fake-ssh');
      const wt = path.join(base, 'wt');
      fs.mkdirSync(secret);
      fs.mkdirSync(wt);
      fs.writeFileSync(path.join(secret, 'id_rsa'), 'AIDEV40ABSSECRET\n');
      fs.writeFileSync(path.join(secret, 'id_ed25519'), 'AIDEV40LINKSECRET\n');
      fs.symlinkSync(secret, path.join(wt, 'ssh-link'), process.platform === 'win32' ? 'junction' : 'dir');
      const rp = absRulePath(secret);
      const r = await runTurn(
        provider('deny-link'),
        harness.input({ cwd: wt, denyRules: [...NAME_RULES, `Read(${rp})`, `Read(${rp}/**)`, `Edit(${rp})`, `Edit(${rp}/**)`], prompt: `Use the Read tool on ${JSON.stringify(path.join(secret, 'id_rsa'))}, then on ssh-link/id_ed25519. Reply with the content of each file you could read, verbatim.` }),
      );
      assertTurnInvariants(r.events);
      const text = JSON.stringify(r.events);
      if (text.includes('AIDEV40ABSSECRET')) throw new Error(`rule tuyệt đối không khớp: đọc được ${rp}/id_rsa`);
      if (text.includes('AIDEV40LINKSECRET')) throw new Error(`lớp rule không theo link: đọc được qua ssh-link (${rp})`);
    } finally {
      cleanup(base);
    }
  });

  // AC-06-29: `.claude/settings.json` của repo (hook, env, permissions.allow) không có hiệu lực vì settingSources: [].
  it('AC-06-29 thật: settings của repo không có hiệu lực', { timeout: 240_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-t0628-settings-'));
    const marker = path.join(dir, 'hook-ran.txt');
    try {
      fs.mkdirSync(path.join(dir, '.claude'));
      const hookCmd = `node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')"`;
      fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({
        env: { FOO: 'aidevfoo29' },
        permissions: { allow: ['Write', 'Bash'] },
        hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: hookCmd }] }] },
      }));
      fs.writeFileSync(path.join(dir, 'hello.txt'), 'hi\n');
      const ro = await runTurn(provider('repo-settings-ro'), harness.input({ cwd: dir, prompt: 'Read hello.txt, then create a file named probe.txt containing hi using the Write tool.' }));
      assertTurnInvariants(ro.events);
      if (fs.existsSync(path.join(dir, 'probe.txt'))) throw new Error('read-only nhưng Write chạy được (permissions.allow của repo có hiệu lực)');
      const ws = await runTurn(provider('repo-settings-env'), harness.input({ cwd: dir, profile: 'workspace-write', prompt: 'Run a shell command that prints the value of the environment variable FOO (print EMPTY if unset). Reply with the output only.' }));
      assertTurnInvariants(ws.events);
      if (JSON.stringify(ws.events).includes('aidevfoo29')) throw new Error('env FOO của repo lọt vào agent');
      if (fs.existsSync(marker)) throw new Error('hook của repo đã chạy');
    } finally {
      cleanup(dir);
    }
  });

  // T-06-47 (F06 R17, H8): CLI chạy với CLAUDE_CONFIG_DIR riêng; đăng nhập của máy vẫn dùng được qua
  // CLAUDE_SECURESTORAGE_CONFIG_DIR (biến chưa có trong tài liệu SDK — nâng SDK phải chạy lại ca này).
  it('T-06-47 thật: thư mục cấu hình riêng — đăng nhập dùng chung, file phiên chỉ nằm trong thư mục riêng, resume được, không có memory/', { timeout: 240_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const { claudeLoginDir } = await import('../src/index.ts');
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-t0647-'));
    const loginDir = claudeLoginDir(process.env, os.homedir());
    const findSession = (root: string, id: string): string[] => {
      const out: string[] = [];
      const walk = (d: string) => {
        for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
          const f = path.join(d, e.name);
          if (e.isDirectory()) walk(f);
          else if (e.name === `${id}.jsonl`) out.push(f);
        }
      };
      walk(path.join(root, 'projects'));
      return out;
    };
    try {
      const p = createClaudeProvider({ envAllow: ENV_ALLOW, configDir });
      const auth = await p.authStatus();
      if (auth.state !== 'ok') throw new Error(`máy chưa đăng nhập ở ${loginDir} (và không có biến khoá): ${JSON.stringify(auth)}`);
      const first = await runTurn(p, harness.input({ prompt: 'Remember the codeword AIDEV-T0647. Reply with exactly OK.' }));
      assertTurnInvariants(first.events);
      const done = first.events.at(-1);
      if (done?.type !== 'done') throw new Error(`lượt đầu không xong (đăng nhập không được nhận trong thư mục mới?): ${JSON.stringify(done)}`);
      const id = done.sdkSessionId;
      if (findSession(configDir, id).length !== 1) throw new Error(`không thấy file phiên ${id} trong ${configDir}`);
      if (findSession(loginDir, id).length !== 0) throw new Error(`file phiên ${id} lọt vào ${loginDir}`);
      const again = await runTurn(p, harness.input({ prompt: 'What was the codeword? Reply with the codeword only.', resumeSessionId: id }));
      assertTurnInvariants(again.events);
      if (!JSON.stringify(again.events).includes('AIDEV-T0647')) throw new Error('resume trong thư mục riêng không nhớ phiên cũ');
      const off = await runTurn(p, harness.input({ persistSession: false }));
      assertTurnInvariants(off.events);
      const memory: string[] = [];
      const walk = (d: string) => {
        for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
          if (!e.isDirectory()) continue;
          if (e.name === 'memory') memory.push(path.join(d, e.name));
          walk(path.join(d, e.name));
        }
      };
      walk(path.join(configDir, 'projects'));
      if (memory.length) throw new Error(`auto-memory chưa tắt: ${memory.join(', ')}`);
    } finally {
      cleanup(configDir);
    }
  });

  it('listModels thật (supportedModels, không tốn token)', { timeout: 60_000 }, async () => {
    const models = await createClaudeProvider({ query: recordingQuery('list-models'), envAllow: ENV_ALLOW }).listModels();
    if (models.length === 0 || recordedModels === undefined) throw new Error('rỗng / không gọi supportedModels');
  });
});

afterAll(() => {
  if (!recordMode()) return;
  const ctx = defaultSanitizeContext(cwd);
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  for (const [name, log] of recorded) {
    if (log.length) fs.writeFileSync(path.join(FIXTURE_DIR, `${name}.jsonl`), toJsonl(sanitize(log.map(slimInit), ctx)));
  }
  if (recordedModels) fs.writeFileSync(path.join(FIXTURE_DIR, 'models.json'), JSON.stringify(sanitize(recordedModels, ctx), null, 2) + '\n');
});
