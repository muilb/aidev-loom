// T-06-27 (F06 R2b): bước `agent` viết lại `/<lệnh>`, kiểm lệnh / skill theo plugin snapshot, chuyển `skills` và `project_instructions`.
import { type AgentStep, AgentStepSchema } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, SessionPlugin, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { agentStep, type AgentStepConfig } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const PLUGIN: SessionPlugin = { path: 'P', name: 'repo', commands: ['hello', 'a:b'], skills: ['review', 'viet.v2'], projectInstructions: 'x' };

async function run(over: Record<string, unknown>, o: {
  plugin?: SessionPlugin | null | Error; rendered?: string; ctx?: Partial<StepContext<AgentStepConfig>>; loop?: boolean; results?: AgentTurnResult[];
} = {}) {
  const step: AgentStep = AgentStepSchema.parse({ id: 's', uses: 'agent', ...(o.loop ? { loop: 'input' } : {}), with: { role: 'implementer', profile: 'read-only', prompt: 'x', ...over } });
  const calls: AgentTurnRequest[] = [];
  const opened: (string | undefined)[] = [];
  const results = [...(o.results ?? [])];
  const plugin = o.plugin === undefined ? PLUGIN : o.plugin;
  const ctx: StepContext<AgentStepConfig> = {
    ...NO_GATEWAYS, step, config: { ...step.with, ...(o.rendered === undefined ? {} : { prompt: o.rendered }) },
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: null },
    project: null, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null },
    agents: {
      run: (req) => (calls.push(req), Promise.resolve(results.shift() ?? { ok: true, finalText: 'ok', sdkSessionId: 'sdk', agent: { provider: 'f', model: 'm' } })),
      noteRateLimited: () => {},
      plugin: (command) => (opened.push(command), plugin instanceof Error ? Promise.reject(plugin) : Promise.resolve(plugin)),
    },
    signal: new AbortController().signal, sleep: () => Promise.resolve(), ...o.ctx,
  };
  return { r: await agentStep.run(ctx), calls, opened: () => opened };
}

describe('steps/agent — slash command, skill, CLAUDE.md của repo (T-06-27)', () => {
  it.each([
    ['/hello world', '/repo:hello world'], ['  /hello', '/repo:hello'], ['/a:b x\ny', '/repo:a:b x\ny'], ['/repo:hello world', '/repo:hello world'],
  ])('AC-06-02: %j → %j; transcript ghi cả hai dạng', async (prompt, rewritten) => {
    const { calls } = await run({ prompt });
    expect(calls[0]).toMatchObject({ prompt: rewritten, slashCommand: rewritten.split(/ /)[0]?.slice('/repo:'.length), userText: `${prompt.trimStart()}\n→ ${rewritten}` });
  });

  it('AC-06-02: lệnh không có trong snapshot, snapshot trống hay không mở được → config_error, không gọi agent', async () => {
    for (const [prompt, plugin, message] of [
      ['/khong-co', PLUGIN, 'lệnh /khong-co không có trong plugin snapshot'], ['/HELLO', PLUGIN, 'lệnh /HELLO không có'], ['/khac:hello', PLUGIN, 'lệnh /khac:hello không có'],
      ['/compact', PLUGIN, 'lệnh /compact không có'], ['/review', PLUGIN, 'lệnh /review không có'], ['/hello', null, 'không có .claude/commands'], ['/hello', new Error('không mở được'), 'không mở được'],
    ] as const) {
      const { r, calls } = await run({ prompt }, { plugin });
      expect(r).toMatchObject({ status: 'failed', reason: 'config_error', message: expect.stringContaining(message) });
      expect(calls).toEqual([]);
    }
  });

  it('chỉ prompt của workflow là lệnh: `/đường/dẫn`, chữ người dùng gõ qua template, tin nhắn chat → gửi nguyên, không mở snapshot', async () => {
    for (const x of [
      await run({ prompt: '/etc/hosts là gì' }), await run({ prompt: 'chạy /hello' }), await run({ prompt: '{{ session.request }}' }, { rendered: '/hello x' }),
      await run({ prompt: '/hello' }, { loop: true, ctx: { turn: { index: 2, input: '/hello x' } } }),
    ]) {
      expect(x.calls[0]).not.toHaveProperty('slashCommand');
      expect(x.calls[0]?.prompt).not.toContain('repo:');
      expect(x.opened()).toEqual([]);
    }
  });

  it('T-05-14: prompt_file xét theo chữ gốc như `prompt`; giá trị template không thành lệnh, tên có template lấy từ chữ đã thay', async () => {
    const file = { prompt: undefined, prompt_file: 'p.md' };
    const from = async (promptText: string | undefined, rendered: string) => (await run(file, { rendered, ctx: { promptText } })).calls[0];
    expect(await from('\n/hello {{params.x}}', '\n/hello thế giới')).toMatchObject({ prompt: '/repo:hello thế giới', slashCommand: 'hello' });
    expect(await from('/{{params.cmd}} a', '/hello a')).toMatchObject({ prompt: '/repo:hello a', slashCommand: 'hello' });
    for (const [raw, rendered] of [['{{session.request}}', '/hello x'], ['{{params.x}}/hello', '/hello'], ['/etc/{{params.x}}', '/etc/hosts'], [undefined, '/hello']] as const) {
      const call = await from(raw, rendered);
      expect(call, String(raw)).not.toHaveProperty('slashCommand');
      expect(call?.prompt, String(raw)).toBe(`\n${rendered}`);
    }
    expect((await run(file, { rendered: '/khong-co', ctx: { promptText: '/khong-co' } })).r).toMatchObject({ reason: 'config_error', message: expect.stringContaining('/khong-co') });
  });

  it('T-05-14: message không gọi lệnh mà bắt đầu bằng `/` có dòng trống đứng trước; message khác và chat giữ đúng chữ đã gõ', async () => {
    const chat = (input: string | null, over: object = {}) => run({ prompt: '{{ session.request }}', ...over }, { loop: true, rendered: '/compact', ctx: { turn: { index: 2, input } } });
    expect((await run({ prompt: '{{ session.request }}' }, { rendered: '/compact' })).calls[0]?.prompt).toBe('\n/compact');
    expect((await run({ prompt: 'x' }, { rendered: 'sửa /a/b' })).calls[0]?.prompt).toBe('sửa /a/b');
    // Khối khác đứng trước thì `/` không còn ở đầu.
    expect((await run({ prompt: '{{ session.request }}' }, { rendered: '/x', ctx: { resumeNote: 'ghi chú' } })).calls[0]?.prompt).toMatch(/^Ghi chú/);
    for (const c of [await chat(null), await chat('/compact')]) expect(c.calls[0]).toMatchObject({ prompt: '/compact', userText: '/compact' });
    // Bước hội thoại có bật skill thì lượt nạp plugin: chữ gõ vào không được thành lệnh của repo.
    expect((await chat('/repo:hello', { skills: 'all' })).calls[0]).toMatchObject({ prompt: '\n/repo:hello', userText: '/repo:hello' });
  });

  it('feedback, yêu cầu sửa và ghi chú đứng sau lệnh (lệnh phải ở đầu message)', async () => {
    const { calls } = await run({ prompt: '/hello world' }, { ctx: { humanFeedback: { comment: 'đổi tên hàm' }, resumeNote: 'engine đã dừng' } as never });
    expect(calls[0]?.prompt.startsWith('/repo:hello world\n\n')).toBe(true);
    expect(calls[0]?.prompt).toMatch(/đổi tên hàm/);
    expect(calls[0]?.prompt).toMatch(/engine đã dừng/);
    expect(calls[0]?.userText).toBe('/hello world\n→ /repo:hello world');
  });

  it('AC-06-31: skills off / vắng → không chuyển, không mở snapshot; all / [tên] → chuyển; tên không có → config_error', async () => {
    for (const over of [{}, { skills: 'off' }]) {
      const { calls, opened } = await run(over);
      expect(calls[0]).not.toHaveProperty('skills');
      expect(opened()).toEqual([]);
    }
    const all = await run({ skills: 'all' });
    expect(all.calls[0]).toMatchObject({ skills: 'all' });
    expect([all.opened(), (await run({ prompt: '/hello x', skills: 'all' })).opened()]).toEqual([[undefined], ['hello']]);
    expect((await run({ skills: ['review', 'viet.v2'] })).calls[0]).toMatchObject({ skills: ['review', 'viet.v2'] });
    for (const plugin of [PLUGIN, null]) {
      const { r, calls } = await run({ skills: ['review', 'la'] }, { plugin });
      expect(r).toMatchObject({ reason: 'config_error', message: expect.stringContaining('la không có trong plugin snapshot') });
      expect(calls).toEqual([]);
    }
  });

  it('project_instructions: chỉ báo cho lõi, không tự đọc; vắng → không có', async () => {
    expect((await run({ project_instructions: true })).calls[0]).toMatchObject({ projectInstructions: true });
    expect((await run({})).calls[0]).not.toHaveProperty('projectInstructions');
  });

  it('lượt thử lại sau lỗi tạm thời / output sai vẫn mang lệnh và skills', async () => {
    const agent = { provider: 'f', model: 'm' };
    const again = await run({ prompt: '/hello', skills: 'all' }, { results: [{ ok: false, code: 'transient', message: 'x', agent }] });
    expect(again.calls).toHaveLength(2);
    expect(again.calls[1]).toMatchObject({ prompt: '/repo:hello', slashCommand: 'hello', skills: 'all' });
    const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };
    const bad = await run({ prompt: '/hello', output_schema: schema }, { results: [{ ok: true, finalText: '', structured: {}, sdkSessionId: 'sdk', agent } as AgentTurnResult] });
    expect(bad.calls[1]).toMatchObject({ slashCommand: 'hello', resumeSessionId: 'sdk', freshPrompt: expect.stringMatching(/^\/repo:hello\n/) });
  });
});
