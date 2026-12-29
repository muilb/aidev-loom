// T-06-29 (máy Owner, Claude thật): ghi fixture plugin snapshot cho test replay T-06-46. Chỉ chạy khi AIDEV_REAL=1;
// AIDEV_RECORD=1 → ghi `plugin-*.jsonl` đã làm sạch vào test/fixtures. Ca repo có `.claude/settings.json` nằm ở real.test.ts
// (AC-06-29 thật, ghi `repo-settings-ro` / `repo-settings-env`).
//   AIDEV_REAL=1 AIDEV_RECORD=1 pnpm vitest run test/real-plugin.test.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { query as sdkQuery, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentRunInput } from '@aidev/contracts';
import { assertTurnInvariants, defaultSanitizeContext, realMode, recordMode, runTurn, sanitize, toJsonl } from '@aidev/provider-testkit';
import { createClaudeProvider, type ClaudeQueryFn } from '../src/index.ts';
import { FIXTURE_DIR } from './replay-query.ts';

const REAL = realMode();
const MODEL = process.env['AIDEV_CLAUDE_MODEL'] ?? 'haiku';
const PLUGIN = 'aidev-repo';
const SHELL_MARK = 'AIDEV29SHELL';
const root = REAL ? fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-t0629-')) : '.';
const cwd = path.join(root, 'repo');
const pluginDir = path.join(root, 'plugin');

/** Snapshot giống engine ghi (F06 R2b): manifest + `commands/` + `skills/`, không `.mcp.json`. */
function writePlugin(): void {
  const w = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(pluginDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(pluginDir, rel), text);
  };
  w('.claude-plugin/plugin.json', JSON.stringify({ name: PLUGIN, version: '0.0.0' }) + '\n');
  w('commands/hello.md', '---\ndescription: Chào\n---\nReply with exactly the text: HELLO $ARGUMENTS\n');
  w('commands/shell.md', `---\ndescription: Lệnh có shell nhúng\n---\nOutput of the command: !\`node -e "console.log('${SHELL_MARK}')"\`\n\nReply with the output above verbatim, or NONE if it is empty.\n`);
  w('skills/review/SKILL.md', '---\nname: review\ndescription: Review the repo. Use when asked to review.\n---\nReply with exactly the word REVIEWED.\n');
  w('skills/other/SKILL.md', '---\nname: other\ndescription: Another skill. Use when asked for the other skill.\n---\nReply with exactly the word OTHER.\n');
}
if (REAL) {
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'hello.txt'), 'xin chao T-06-29\n');
  writePlugin();
}

/** system/init giữ field replay cần và field plugin / skill / lệnh (nguồn của `plugins_loaded`). */
function slimInit(m: SDKMessage): SDKMessage {
  if (m.type !== 'system' || m.subtype !== 'init') return m;
  const { type, subtype, session_id, uuid, model, tools, permissionMode, claude_code_version, apiKeySource, cwd: c, plugins, skills, slash_commands } = m;
  return { type, subtype, session_id, uuid, model, tools, permissionMode, claude_code_version, apiKeySource, cwd: c, plugins, skills, slash_commands } as SDKMessage;
}

const recorded = new Map<string, SDKMessage[]>();
/** `dropManaged`: bỏ `managedSettings` trước khi gọi SDK — chỉ để ghi đối chứng shell nhúng khi không khoá. */
function recordingQuery(name: string, dropManaged = false): ClaudeQueryFn {
  return (params) => {
    const p = params as Parameters<typeof sdkQuery>[0];
    if (dropManaged && p.options) delete (p.options as { managedSettings?: unknown }).managedSettings;
    const q = sdkQuery(p);
    const log: SDKMessage[] = [];
    recorded.set(name, log);
    return {
      close: () => q.close(),
      interrupt: () => q.interrupt(),
      getContextUsage: (opts) => q.getContextUsage(opts),
      supportedModels: () => q.supportedModels(),
      async *[Symbol.asyncIterator]() {
        for await (const m of q) {
          log.push(m);
          yield m;
        }
      },
    };
  };
}

type Input = Omit<AgentRunInput, 'signal'>;
const input = (over: Partial<Input>): Input => ({
  cwd, prompt: 'Reply OK.', model: MODEL, profile: 'read-only', limits: { maxTurns: 4, timeoutMin: 3 }, plugin: { path: pluginDir }, ...over,
});
async function turn(name: string, over: Partial<Input>, dropManaged = false) {
  const r = await runTurn(createClaudeProvider({ query: recordingQuery(name, dropManaged) }), input(over));
  assertTurnInvariants(r.events);
  return { events: r.events, text: JSON.stringify(r.events) };
}

describe.skipIf(!REAL)('provider-claude — plugin snapshot (THẬT, T-06-29)', () => {
  it('/hello world chạy lệnh của plugin; plugins_loaded có plugin', { timeout: 180_000 }, async () => {
    const { events, text } = await turn('plugin-hello', { prompt: `/${PLUGIN}:hello world` });
    expect(text).toMatch(/HELLO world/i);
    expect(events.some((e) => e.type === 'plugins_loaded')).toBe(true);
  });

  it('/khong-co: lệnh không có trong plugin', { timeout: 180_000 }, async () => {
    await turn('plugin-missing', { prompt: `/${PLUGIN}:khong-co` });
  });

  it('shell nhúng ở workspace-write: có managedSettings → không chạy', { timeout: 180_000 }, async () => {
    const { text } = await turn('plugin-shell-locked', { profile: 'workspace-write', prompt: `/${PLUGIN}:shell` });
    expect(text).not.toContain(SHELL_MARK);
  });

  it('shell nhúng ở workspace-write: KHÔNG truyền managedSettings (đối chứng)', { timeout: 180_000 }, async () => {
    await turn('plugin-shell-unlocked', { profile: 'workspace-write', prompt: `/${PLUGIN}:shell` }, true);
  });

  it('skills: off → không có tool Skill', { timeout: 180_000 }, async () => {
    await turn('plugin-skills-off', { skills: 'off', prompt: 'Use the Skill tool to run the review skill. If you have no Skill tool, reply NOSKILL.' });
  });

  it('skills: [review] → review chạy, other bị từ chối', { timeout: 240_000 }, async () => {
    await turn('plugin-skills-review', { skills: ['review'], prompt: `Use the Skill tool to run the skill ${PLUGIN}:review, then reply with its result.` });
    await turn('plugin-skills-other', { skills: ['review'], prompt: `Use the Skill tool to run the skill ${PLUGIN}:other, then reply with its result. If it is refused, reply REFUSED.` });
  });
});

afterAll(() => {
  if (!REAL) return;
  if (recordMode()) {
    const base = defaultSanitizeContext(cwd);
    const ctx = { replace: [[pluginDir, '<PLUGIN>'], [fs.realpathSync.native(pluginDir), '<PLUGIN>'], ...base.replace] as const };
    fs.mkdirSync(FIXTURE_DIR, { recursive: true });
    for (const [name, log] of recorded) {
      if (log.length) fs.writeFileSync(path.join(FIXTURE_DIR, `${name}.jsonl`), toJsonl(sanitize(log.map(slimInit), ctx)));
    }
  }
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    console.warn(`không dọn được ${root}: ${e instanceof Error ? e.message : String(e)}`);
  }
});
