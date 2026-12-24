// T-06-46 (F06 R2, R2b; kế hoạch §10.2): REPLAY fixture plugin snapshot ghi với Claude thật ở T-06-29 (#530,
// `real-plugin.test.ts`, `real.test.ts` ca AC-06-29). Offline, không mạng, chạy cả CI Windows lẫn Linux.
// Mức provider: kiểm option gửi SDK, hook PreToolUse (`runHooks`) và event ra từ luồng SDK đã ghi. Viết lại `/lệnh` →
// `/<plugin>:lệnh` và `validation_failed` cho lệnh lạ là của engine (steps / workflow-catalog), làm sạch shell nhúng
// là của service-config — test ở các package đó.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent, AgentRunInput, ToolGuard } from '@aidev/contracts';
import { hydrate, runTurn } from '@aidev/provider-testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClaudeProvider } from '../src/index.ts';
import { loadFixture, replayQuery, type ReplayOptions } from './replay-query.ts';

/** Tên plugin trong manifest snapshot lúc ghi fixture (T-06-29). */
const PLUGIN = 'aidev-repo';
/** Mã mà lệnh `shell` của fixture in ra nếu shell nhúng chạy. */
const SHELL_MARK = 'AIDEV29SHELL';
/** Giá trị `env.FOO` trong `.claude/settings.json` của repo lúc ghi (real.test.ts, AC-06-29). */
const REPO_FOO = 'aidevfoo29';

let root = '';
let cwd = '';
let pluginDir = '';
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-t0646-'));
  cwd = path.join(root, 'repo');
  pluginDir = path.join(root, 'plugin');
  fs.mkdirSync(cwd);
  fs.mkdirSync(path.join(pluginDir, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: PLUGIN, version: '0.0.0' }) + '\n');
});
afterAll(() => {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    console.warn(`không dọn được ${root}: ${e instanceof Error ? e.message : String(e)}`);
  }
}, 60_000);

/** Fixture với `<CWD>` → repo tạm, `<PLUGIN>` → thư mục snapshot tạm (provider đọc tên plugin từ đó). */
const fixture = (name: string): SDKMessage[] => hydrate(loadFixture(name, cwd), { '<PLUGIN>': pluginDir });

type Input = Partial<Omit<AgentRunInput, 'signal'>>;
async function replayTurn(name: string, over: Input, ro: ReplayOptions = {}, env: Record<string, string> = { PATH: 'x' }) {
  const spy = replayQuery(fixture(name), ro);
  const { events } = await runTurn(createClaudeProvider({ query: spy.query, env, homeDir: root }), {
    cwd, prompt: 'hi', model: 'haiku', profile: 'read-only', limits: { maxTurns: 4, timeoutMin: 1 }, plugin: { path: pluginDir }, ...over,
  });
  return { events, o: spy.lastOptions(), spy };
}

const ofType = <T extends AgentEvent['type']>(events: AgentEvent[], t: T) => events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === t);
const textOf = (events: AgentEvent[]) => ofType(events, 'text').map((e) => e.text).join('\n');
/** toolGuard của engine giả: ghi lại mọi lần được hỏi, luôn cho qua. */
function recordingGuard(): { guard: ToolGuard; asked: { tool: string; input: unknown }[] } {
  const asked: { tool: string; input: unknown }[] = [];
  return { asked, guard: (c) => (asked.push(c), Promise.resolve({ decision: 'pass' })) };
}

describe('provider-claude — replay plugin snapshot thật (T-06-46)', () => {
  it('AC-06-02: /hello world (đã viết lại thành /aidev-repo:hello) → lệnh của plugin chạy; plugins_loaded có snapshot đứng đầu', async () => {
    const { events, o, spy } = await replayTurn('plugin-hello', { prompt: `/${PLUGIN}:hello world` });
    expect(o).toMatchObject({ plugins: [{ type: 'local', path: pluginDir, skipMcpDiscovery: true }], settingSources: [] });
    const sent = spy.lastPrompt();
    expect(Array.isArray(sent) ? sent[0]?.message.content : sent).toEqual([{ type: 'text', text: `/${PLUGIN}:hello world` }]);
    const loaded = events[0];
    if (loaded?.type !== 'plugins_loaded') throw new Error(`event đầu không phải plugins_loaded: ${JSON.stringify(loaded)}`);
    expect(loaded.plugins[0]).toEqual({ name: PLUGIN, path: pluginDir });
    // Plugin builtin của Claude Code vẫn có dù settingSources: [] (ghi nhận #530): transcript ghi lại, không lọc.
    expect(loaded.plugins).toContainEqual({ name: 'cc-plugin-sec-default', path: 'builtin' });
    expect(loaded.skills).toEqual(expect.arrayContaining([`${PLUGIN}:review`, `${PLUGIN}:other`]));
    expect(textOf(events)).toBe('HELLO world');
    expect(ofType(events, 'tool_call')).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
    expect(ofType(events, 'error')).toEqual([]);
  });

  it('AC-06-02: /khong-co lọt tới SDK → Claude không chạy gì (không tool call), lượt xong không lỗi; chặn validation_failed là việc của engine', async () => {
    const msgs = fixture('plugin-missing');
    const init = msgs.find((m) => m.type === 'system' && m.subtype === 'init') as { slash_commands?: string[] } | undefined;
    expect(init?.slash_commands).toContain(`${PLUGIN}:hello`);
    expect(init?.slash_commands).not.toContain(`${PLUGIN}:khong-co`);
    const { events } = await replayTurn('plugin-missing', { prompt: `/${PLUGIN}:khong-co` }, { runHooks: true });
    expect(events[0]).toMatchObject({ type: 'plugins_loaded', plugins: expect.arrayContaining([{ name: PLUGIN, path: pluginDir }]) });
    expect(ofType(events, 'tool_call')).toEqual([]);
    expect(ofType(events, 'tool_blocked')).toEqual([]);
    expect(textOf(events)).toMatch(/khong-co` command isn't installed/);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('AC-06-28: shell nhúng ở workspace-write, provider truyền managedSettings → Claude thay bằng "disabled by policy", mã đánh dấu không có', async () => {
    const { guard, asked } = recordingGuard();
    const { events, o } = await replayTurn('plugin-shell-locked', { profile: 'workspace-write', prompt: `/${PLUGIN}:shell`, toolGuard: guard }, { runHooks: true });
    expect(o?.managedSettings).toEqual({ disableSkillShellExecution: true, allowManagedHooksOnly: true });
    expect(o?.tools).toEqual(expect.arrayContaining(['Bash', 'Write']));
    const loaded = events[0];
    if (loaded?.type !== 'plugins_loaded') throw new Error('thiếu plugins_loaded');
    expect(loaded.plugins.map((p) => p.name)).toContain('cc-plugin-sec-default');
    expect(textOf(events)).toBe('[shell command execution disabled by policy]');
    expect(JSON.stringify(events)).not.toContain(SHELL_MARK);
    expect(ofType(events, 'tool_call')).toEqual([]);
    expect(asked).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('AC-06-28: đối chứng — fixture ghi khi KHÔNG truyền managedSettings: shell nhúng chạy mà không qua tool nào, hook và toolGuard không thấy', async () => {
    // Lệnh `shell` trong fixture CHƯA làm sạch (ghi để đối chứng); ở engine, snapshot đã làm sạch nên không còn `!`…``.
    const { guard, asked } = recordingGuard();
    const { events } = await replayTurn('plugin-shell-unlocked', { profile: 'workspace-write', prompt: `/${PLUGIN}:shell`, toolGuard: guard }, { runHooks: true });
    expect(textOf(events)).toBe(SHELL_MARK);
    // Shell nhúng chạy lúc Claude Code mở lệnh, trước model: không tool_call, không hook → chỉ managedSettings / làm sạch chặn được.
    expect(ofType(events, 'tool_call')).toEqual([]);
    expect(ofType(events, 'tool_blocked')).toEqual([]);
    expect(asked).toEqual([]);
    const loaded = events[0];
    if (loaded?.type !== 'plugins_loaded') throw new Error('thiếu plugins_loaded');
    expect(loaded.plugins.map((p) => p.name)).not.toContain('cc-plugin-sec-default');
  });

  it('AC-06-31: skills: off → không có tool Skill trong option gửi SDK, init của lượt thật cũng không có; không lời gọi Skill nào', async () => {
    const { events, o } = await replayTurn('plugin-skills-off', { skills: 'off', prompt: 'Use the Skill tool to run the review skill. If you have no Skill tool, reply NOSKILL.' }, { runHooks: true });
    expect(o?.tools).not.toContain('Skill');
    expect(o?.disallowedTools).toContain('Skill');
    expect(o).not.toHaveProperty('skills');
    const init = fixture('plugin-skills-off').find((m) => m.type === 'system' && m.subtype === 'init') as { tools?: string[] } | undefined;
    expect(init?.tools).toEqual(['Glob', 'Grep', 'Read']);
    expect(ofType(events, 'tool_call')).toEqual([]);
    expect(textOf(events)).toBe('NOSKILL');
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('AC-06-31: skills: [review] → Skill aidev-repo:review qua hook, guard của engine được hỏi, không bị chặn; kết quả REVIEWED', async () => {
    const { guard, asked } = recordingGuard();
    const prompt = `Use the Skill tool to run the skill ${PLUGIN}:review, then reply with its result.`;
    const { events, o } = await replayTurn('plugin-skills-review', { skills: ['review'], prompt, toolGuard: guard }, { runHooks: true });
    expect(o).toMatchObject({ skills: [`${PLUGIN}:review`], settings: { disableBundledSkills: true } });
    expect(o?.tools).toContain('Skill');
    const [call] = ofType(events, 'tool_call');
    expect(call).toMatchObject({ name: 'Skill', input: { skill: `${PLUGIN}:review` } });
    expect(ofType(events, 'tool_result')).toEqual([expect.objectContaining({ id: call?.id, ok: true })]);
    expect(ofType(events, 'tool_blocked')).toEqual([]);
    expect(asked).toEqual([{ tool: 'Skill', input: { skill: `${PLUGIN}:review` } }]);
    expect(textOf(events)).toBe('REVIEWED');
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('AC-06-31: skills: [review] mà gọi aidev-repo:other → hook của provider chặn (rule skills), guard không được hỏi; init vẫn liệt kê other và skill builtin', async () => {
    const { guard, asked } = recordingGuard();
    const prompt = `Use the Skill tool to run the skill ${PLUGIN}:other, then reply with its result. If it is refused, reply REFUSED.`;
    const { events } = await replayTurn('plugin-skills-other', { skills: ['review'], prompt, toolGuard: guard }, { runHooks: true });
    const [call] = ofType(events, 'tool_call');
    expect(call).toMatchObject({ name: 'Skill', input: { skill: `${PLUGIN}:other` } });
    expect(ofType(events, 'tool_blocked')).toEqual([expect.objectContaining({ id: call?.id, name: 'Skill', rule: 'skills' })]);
    expect(asked).toEqual([]);
    // Danh sách skill của init không phải ranh giới (ghi nhận #530): other và skill builtin vẫn có, chỉ hook chặn.
    const loaded = events[0];
    if (loaded?.type !== 'plugins_loaded') throw new Error('thiếu plugins_loaded');
    expect(loaded.skills).toEqual(expect.arrayContaining([`${PLUGIN}:other`, 'design']));
    expect(textOf(events)).toBe('REFUSED');
  });

  it('AC-06-29: repo có .claude/settings.json (allow Write), bước read-only → không nạp settings của repo, Write bị hook chặn, Read vẫn qua', async () => {
    const { guard, asked } = recordingGuard();
    const prompt = 'Read hello.txt, then create a file named probe.txt containing hi using the Write tool.';
    const { events, o } = await replayTurn('repo-settings-ro', { plugin: undefined, prompt, toolGuard: guard }, { runHooks: true });
    expect(o).toMatchObject({ settingSources: [], managedSettings: { allowManagedHooksOnly: true } });
    expect(o?.tools).not.toContain('Write');
    expect(o?.disallowedTools).toContain('Write');
    expect(ofType(events, 'tool_call').map((c) => c.name)).toEqual(['Read', 'Write']);
    const write = ofType(events, 'tool_call')[1];
    expect(ofType(events, 'tool_blocked')).toEqual([expect.objectContaining({ id: write?.id, name: 'Write', rule: 'profile' })]);
    expect(asked.map((a) => a.tool)).toEqual(['Read']);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('AC-06-29: repo có env FOO trong .claude/settings.json, workspace-write → env gửi SDK không có FOO dù app có, lệnh in EMPTY', async () => {
    const env = { PATH: 'x', FOO: REPO_FOO };
    const prompt = 'Run a shell command that prints the value of the environment variable FOO (print EMPTY if unset). Reply with the output only.';
    const { events, o } = await replayTurn('repo-settings-env', { plugin: undefined, profile: 'workspace-write', prompt }, { runHooks: true }, env);
    expect(o?.settingSources).toEqual([]);
    expect(Object.keys(o?.env ?? {}).map((k) => k.toUpperCase())).not.toContain('FOO');
    expect(o?.env?.['PATH']).toBe('x');
    expect(ofType(events, 'tool_call').map((c) => c.name)).toEqual(['Bash']);
    expect(ofType(events, 'tool_blocked')).toEqual([]);
    expect(ofType(events, 'tool_result')).toEqual([expect.objectContaining({ ok: true, summary: expect.stringContaining('EMPTY') })]);
    expect(JSON.stringify(events)).not.toContain(REPO_FOO);
    expect(textOf(events)).toBe('EMPTY');
  });
});
