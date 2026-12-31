// T-06-27 (F06 R2b): lõi mở plugin snapshot theo khe `plugin` của session ở từng lượt, chuyển `plugin` / `skills` / CLAUDE.md.
// T-06-58: `<AIDEV_HOME>` là thư mục tạm thật (runner ghi transcript bằng fs thật vào đó), xoá sau mỗi ca; đường dẫn plugin,
// db và rule deny mong đợi đều tính từ thư mục này nên kiểm tra guard giữ nguyên ý nghĩa trên cả Windows lẫn POSIX.
import fs from 'node:fs';
import path from 'node:path';
import type { AgentSkills } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toRulePath } from '../../guard/src/deny-rules.ts';
import type { AgentTurnRequest, SessionPlugin, StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { manifest, reply, scriptedProvider, TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID, tempHome } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
let HOME = '';
let PLUGIN: SessionPlugin;
/** Gọi guard trong lúc lượt đang chạy: đọc file trong plugin, đọc db, tool `Skill`. */
let CALLS: { tool: string; input: Record<string, unknown> }[];
beforeEach(() => {
  HOME = tempHome();
  PLUGIN = { path: path.join(HOME, 'plugins', 'h1', 'plugin'), name: 'repo', commands: ['hello'], skills: ['review'], projectInstructions: 'Quy tắc repo' };
  CALLS = [
    { tool: 'Read', input: { file_path: path.join(PLUGIN.path, 'a.md') } }, { tool: 'Read', input: { file_path: path.join(HOME, 'aidev.db') } }, { tool: 'Skill', input: { skill: 'repo:review' } },
  ];
});
afterEach(() => {
  ch?.dispose();
  fs.rmSync(HOME, { recursive: true, force: true });
});
type Want = Pick<AgentTurnRequest, 'slashCommand' | 'skills' | 'projectInstructions' | 'systemAppend'>;

async function turn(want: Want, o: { slot?: unknown; open?: ((slot: unknown) => Promise<SessionPlugin | null>) | null; slashCommands?: boolean } = {}) {
  const slots: unknown[] = [];
  const commands: unknown[] = [];
  let error: string | null = null;
  const guard: string[] = [];
  const fake = scriptedProvider('fake');
  if (o.slashCommands !== false) Object.assign(fake, { manifest: { ...manifest('fake'), capabilities: { ...manifest('fake').capabilities, slashCommands: true } } });
  fake.push(async function* (input) {
    for (const c of CALLS) {
      const d = await input.toolGuard?.(c);
      guard.push(d?.decision === 'deny' ? d.rule : 'pass');
    }
    yield* reply('ok');
  });
  const step: StepType = {
    ...TEST_AGENT_STEP,
    async run(ctx) {
      const r = await ctx.agents.run({ role: 'assistant', profile: 'read-only', prompt: '/repo:hello', maxTurns: 1, timeoutMin: 1, continueSession: false, ...want });
      if (r.ok) return { status: 'passed', output: {} };
      error = `${r.code}: ${r.message}`;
      return { status: 'failed', reason: 'step_failed', findings: [], message: error };
    },
  };
  const open = o.open === undefined ? () => Promise.resolve(PLUGIN) : o.open;
  ch = chatHarness({
    providers: [fake], agentStep: step, home: HOME,
    guardHost: { home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData', realpath: (p) => p, listDir: () => [] },
    snapshotSlots: [{ key: 'plugin', build: () => Promise.resolve(o.slot === undefined ? { hash: 'h1' } : o.slot) }],
    ...(open ? { openPlugin: (s: unknown, c?: string) => (slots.push(s), commands.push(c), open(s)) } : {}),
  });
  await ch.create('x', { projectId: PROJECT_ID });
  await ch.settle();
  return { input: fake.inputs[0], runs: fake.inputs.length, slots, commands, error, guard };
}

describe('kernel/runner — plugin của lượt (T-06-27)', () => {
  it('AC-06-02 (engine): lượt slash command mang `plugin` mở từ khe của session; guard mở đọc đúng thư mục đó; không có `skills`', async () => {
    const r = await turn({ slashCommand: 'hello' });
    expect([r.slots, r.commands]).toEqual([[{ hash: 'h1' }], ['hello']]);
    expect(r.input).toMatchObject({ prompt: '/repo:hello', plugin: { path: PLUGIN.path } });
    expect(r.input).not.toHaveProperty('skills');
    expect(r.guard).toEqual(['pass', 'sensitive', 'profile']);
    const home = toRulePath(HOME);
    expect(home).toMatch(/^\/\/./);
    expect(r.input?.denyRules).toContain(`Edit(${home}/**)`);
    expect(r.input?.denyRules).not.toContain(`Read(${home}/**)`);
  });

  it('AC-06-31: `skills` khác off → chuyển plugin + danh sách; off / vắng → không mở snapshot, không mở quyền đọc', async () => {
    const on = await turn({ skills: ['review'] });
    expect(on.commands).toEqual([undefined]);
    expect(on.input).toMatchObject({ plugin: { path: PLUGIN.path }, skills: ['review'] });
    expect(on.guard).toEqual(['pass', 'sensitive', 'pass']);
    ch.dispose();
    for (const skills of ['off', undefined, []] as (AgentSkills | undefined)[]) {
      const off = await turn(skills === undefined ? {} : { skills });
      expect(off.slots).toEqual([]);
      expect(off.input).not.toHaveProperty('plugin');
      expect(off.input).not.toHaveProperty('skills');
      expect(off.guard).toEqual(['sensitive', 'sensitive', 'profile']);
      ch.dispose();
    }
  });

  it('CLAUDE.md chỉ vào systemAppend khi bật project_instructions, sau chỉ dẫn của vai trò, cả với provider không có slash command; không nạp plugin', async () => {
    const on = await turn({ projectInstructions: true, systemAppend: 'Vai trò' }, { slashCommands: false });
    expect(on.input?.systemAppend).toMatch(/^Vai trò\n\n.*\nQuy tắc repo$/s);
    expect(on.input).not.toHaveProperty('plugin');
    ch.dispose();
    const off = await turn({ slashCommand: 'hello', skills: 'all', systemAppend: 'Vai trò' });
    expect(off.input?.systemAppend).toBe('Vai trò');
    ch.dispose();
    expect((await turn({ projectInstructions: true, systemAppend: 'V' }, { open: () => Promise.resolve({ ...PLUGIN, projectInstructions: null }) })).input?.systemAppend).toBe('V');
  });

  it.each<[string, Want]>([['slash command', { slashCommand: 'hello' }], ['skills all', { skills: 'all' }], ['skills [tên]', { skills: ['review'] }], ['project_instructions', { projectInstructions: true }]])(
    'INV-04: %s mà snapshot không mở được (mất, sai hash, khe ghi lỗi, port chưa nối) → lượt không chạy, lỗi nói rõ', async (_n, want) => {
      for (const o of [{ open: () => Promise.resolve(null) }, { slot: { error: 'too_large' }, open: () => Promise.resolve(null) }, { open: null }]) {
        const r = await turn(want, o);
        expect(r.runs).toBe(0);
        expect(r.error).toContain('plugin snapshot của session không mở được');
        ch.dispose();
      }
    });

  it('khe trống (repo không có gì): `skills: all` và project_instructions chạy bình thường, slash command và skill gọi tên thì không', async () => {
    for (const want of [{ skills: 'all' as const }, { projectInstructions: true }]) {
      const r = await turn(want, { slot: null });
      expect([r.runs, r.input?.plugin, r.input?.skills]).toEqual([1, undefined, undefined]);
      ch.dispose();
    }
    for (const want of [{ slashCommand: 'hello' }, { skills: ['review'] }]) {
      const r = await turn(want, { slot: null });
      expect([r.runs, r.error]).toEqual([0, expect.stringContaining('không có plugin snapshot')]);
      ch.dispose();
    }
  });

  it('provider không chạy được slash command (Codex) → model_unavailable, không gửi prompt `/…` như chữ thường', async () => {
    for (const want of [{ slashCommand: 'hello' }, { skills: 'all' as const }]) {
      const r = await turn(want, { slashCommands: false });
      expect([r.runs, r.error]).toEqual([0, expect.stringContaining('model_unavailable: provider fake không chạy được slash command')]);
      ch.dispose();
    }
  });
});
