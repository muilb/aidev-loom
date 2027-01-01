// T-06-27 (ADR-004, F06 R2b): plugin snapshot, tool Skill và lớp `managedSettings` ở provider-claude (offline, message tổng hợp).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { PLUGINS_LOADED_LIMITS, type AgentRunInput, type AgentSkills } from '@aidev/contracts';
import { runTurn } from '@aidev/provider-testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClaudeProvider } from '../src/index.ts';
import { type ReplayOptions, replayQuery } from './replay-query.ts';

let dir = '';
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude plugin '));
  fs.mkdirSync(path.join(dir, '.claude-plugin'));
  fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), '{"name":"repo"}');
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const msg = (m: Record<string, unknown>) => ({ session_id: 's', uuid: 'u', parent_tool_use_id: null, ...m }) as unknown as SDKMessage;
const init = (over: Record<string, unknown> = {}) => msg({ type: 'system', subtype: 'init', model: 'haiku', tools: [], plugins: [{ name: 'repo', path: dir }], ...over });
const call = (name: string, input: unknown, id = name) => msg({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } });
const done = msg({ type: 'result', subtype: 'success', is_error: false, result: 'xong', usage: { input_tokens: 1, output_tokens: 1 }, errors: [] });

async function turn(over: Partial<AgentRunInput>, messages: SDKMessage[] = [init(), done], ro: ReplayOptions = {}) {
  const spy = replayQuery(messages, ro);
  const { events } = await runTurn(createClaudeProvider({ query: spy.query, env: { PATH: 'x' }, homeDir: dir }), {
    cwd: dir, prompt: 'hi', model: 'haiku', profile: 'read-only', limits: { maxTurns: 2, timeoutMin: 1 }, ...over,
  });
  return { events, o: spy.lastOptions() };
}

describe('provider-claude — plugin snapshot (T-06-27)', () => {
  it('AC-06-28: lớp tắt shell nhúng và chặn hook ngoài luôn bật, có hay không có plugin; không dùng allowManagedPermissionRulesOnly', async () => {
    for (const over of [{}, { plugin: { path: dir } }, { plugin: { path: dir }, skills: 'all' as const }]) {
      expect((await turn(over)).o?.managedSettings).toEqual({ disableSkillShellExecution: true, allowManagedHooksOnly: true });
    }
  });

  it('AC-06-02: plugin → `plugins` local bỏ MCP, settingSources vẫn []; không skills thì không có tool Skill', async () => {
    const { o } = await turn({ plugin: { path: dir } });
    expect(o).toMatchObject({ plugins: [{ type: 'local', path: dir, skipMcpDiscovery: true }], settingSources: [], mcpServers: {}, strictMcpConfig: true });
    expect(o?.tools).not.toContain('Skill');
    expect(o?.disallowedTools).toContain('Skill');
    expect(o).not.toHaveProperty('skills');
    expect((await turn({})).o).not.toHaveProperty('plugins');
  });

  it('AC-06-31: skills all / [tên] → tool Skill trong ngữ cảnh, tên đầy đủ; danh sách không để `Skill` trần trong allowedTools; off, rỗng, thiếu plugin → không có', async () => {
    const all = (await turn({ plugin: { path: dir }, skills: 'all' })).o;
    expect(all).toMatchObject({ skills: 'all', settings: { disableBundledSkills: true } });
    const some = (await turn({ plugin: { path: dir }, skills: ['review', 'viet.v2'], denyRules: ['Read(x)'] })).o;
    expect(some).toMatchObject({ skills: ['repo:review', 'repo:viet-v2'], settings: { permissions: { deny: ['Read(x)'] }, disableBundledSkills: true } });
    for (const o of [all, some]) {
      expect(o?.tools).toContain('Skill');
      expect(o?.disallowedTools).not.toContain('Skill');
      expect(o?.disallowedTools).toContain('SlashCommand');
      expect(o?.allowedTools).not.toContain('Skill');
    }
    for (const over of [{ plugin: { path: dir }, skills: 'off' as const }, { plugin: { path: dir }, skills: [] }, { skills: 'all' as const }]) {
      const { o } = await turn(over);
      expect(o?.tools).not.toContain('Skill');
      expect(o?.disallowedTools).toContain('Skill');
      expect(o).not.toHaveProperty('skills');
    }
  });

  it('AC-06-31: hook từ chối Skill ngoài danh sách, thiếu tiền tố, của plugin khác, input lạ; skill đúng vẫn qua guard của engine', async () => {
    const asked: unknown[] = [];
    const toolGuard = (c: { tool: string; input: unknown }) => (asked.push(c.input), Promise.resolve({ decision: 'pass' as const }));
    const inputs: unknown[] = [{ skill: 'repo:review' }, { skill: 'repo:khac' }, { skill: 'review' }, { skill: 'it:review' }, { skill: 'repo:review2' }, { skill: ['repo:review'] }, null];
    const blocked = async (skills: AgentSkills | undefined) => {
      asked.length = 0;
      const { events } = await turn({ plugin: { path: dir }, ...(skills ? { skills } : {}), toolGuard }, [init(), ...inputs.map((x, i) => call('Skill', x, `t${i}`)), done], { runHooks: true });
      return events.flatMap((e) => (e.type === 'tool_blocked' ? [`${e.id}:${e.rule}`] : []));
    };
    expect(await blocked(['review'])).toEqual([1, 2, 3, 4, 5, 6].map((i) => `t${i}:skills`));
    expect(asked).toEqual([{ skill: 'repo:review' }]);
    expect(await blocked('all')).toEqual([2, 3, 5, 6].map((i) => `t${i}:skills`));
    expect(await blocked(undefined)).toHaveLength(inputs.length);
    expect(asked).toEqual([]);
  });

  it('F07 R3b: plugin không được nạp (init không liệt kê) hoặc plugin.json không đọc được → lỗi rõ, không chạy tiếp', async () => {
    const lost = await turn({ plugin: { path: dir } }, [init({ plugins: [], plugin_errors: [{ plugin: 'repo', type: 'x', message: 'hỏng' }] }), call('Read', {}), done]);
    expect(lost.events.at(-1)).toMatchObject({ type: 'error', code: 'internal', message: expect.stringMatching(/không nạp được plugin snapshot "repo" \(repo: hỏng\)/) });
    expect(lost.events.some((e) => e.type === 'tool_call')).toBe(false);
    // F07 R3b: phiên đã mở nhưng là lỗi cấu hình → không báo `died`, bước review dừng như cũ.
    expect(lost.events.some((e) => e.type === 'provider_session')).toBe(true);
    expect(lost.events.at(-1)).not.toHaveProperty('died');
    const broken = await turn({ plugin: { path: path.join(dir, 'khong-co') }, skills: 'all' });
    expect(broken.events.at(-1)).toMatchObject({ type: 'error', code: 'internal' });
  });

  it('F06 R2b: init → plugins_loaded (plugin snapshot + managed, skill) đứng đầu lượt; init rỗng hoặc thiếu trường → không phát', async () => {
    const it2 = { name: 'it-tools', path: '/managed/it', version: '9' };
    const { events } = await turn({ plugin: { path: dir }, skills: ['review'] }, [init({ plugins: [{ name: 'repo', path: dir }, it2], skills: ['repo:review', 'it-tools:audit'] }), done]);
    expect(events[0]).toEqual({ type: 'plugins_loaded', plugins: [{ name: 'repo', path: dir }, { name: 'it-tools', path: '/managed/it' }], skills: ['repo:review', 'it-tools:audit'] });
    expect(events.filter((e) => e.type === 'plugins_loaded')).toHaveLength(1);
    for (const over of [{ plugins: [], skills: [] }, { plugins: undefined, skills: undefined }]) {
      const r = await turn({}, [init(over), done]);
      expect(r.events.some((e) => e.type === 'plugins_loaded')).toBe(false);
    }
  });

  it('F06 R2b: plugins_loaded bỏ ký tự điều khiển / đảo chiều, bỏ mục không tên, cắt theo trần và đặt truncated', async () => {
    const many = Array.from({ length: PLUGINS_LOADED_LIMITS.plugins + 3 }, (_, i) => ({ name: `p${i}`, path: `/x/${i}` }));
    const skills = ['ok\u202Eevil\u0007', '', 'y'.repeat(PLUGINS_LOADED_LIMITS.name + 10), ...Array.from({ length: PLUGINS_LOADED_LIMITS.skills }, (_, i) => `s${i}`)];
    const { events } = await turn({}, [init({ plugins: [{ name: '\u200F', path: '/z' }, { name: 'a\nb' }, ...many], skills }), done]);
    const e = events.find((x) => x.type === 'plugins_loaded');
    if (e?.type !== 'plugins_loaded') throw new Error('thiếu plugins_loaded');
    expect(e.truncated).toBe(true);
    expect(e.plugins).toHaveLength(PLUGINS_LOADED_LIMITS.plugins);
    expect(e.plugins[0]).toEqual({ name: 'ab' });
    expect(e.skills).toHaveLength(PLUGINS_LOADED_LIMITS.skills);
    expect(e.skills.slice(0, 2)).toEqual(['okevil', 'y'.repeat(PLUGINS_LOADED_LIMITS.name)]);
    const small = await turn({}, [init({ plugins: [{ name: 'repo', path: dir }], skills: ['repo:a'] }), done]);
    expect(small.events[0]).not.toHaveProperty('truncated');
  });

  it('F06 R2b: plugin snapshot không nạp được → plugins_loaded của cái đã nạp vẫn ghi, rồi mới tới lỗi', async () => {
    const { events } = await turn({ plugin: { path: dir } }, [init({ plugins: [{ name: 'it-tools', path: '/managed/it' }], skills: ['it-tools:audit'] }), call('Read', {}), done]);
    expect(events[0]).toMatchObject({ type: 'plugins_loaded', plugins: [{ name: 'it-tools' }] });
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'internal', message: expect.stringMatching(/không nạp được plugin snapshot "repo"/) });
  });
});
