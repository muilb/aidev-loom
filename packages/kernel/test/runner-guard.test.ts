// T-06-04: guard gắn vào lượt chat — worktree = thư mục project (F06 R9b), event `tool_blocked`.
import type { AgentEvent, AgentRunInput } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { GuardHost } from '../src/guard/index.ts';
import { isWithin, pathKey } from '../src/guard/paths.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

const exist = new Set(['C:\\', 'C:\\repo', 'C:\\repo\\web-shop', 'C:\\repo\\web-shop\\src', 'C:\\repo\\notes.md', 'C:\\Users\\dev'].map(pathKey));
const host: GuardHost = {
  home: 'C:\\Users\\dev',
  appData: 'C:\\Users\\dev\\AppData\\Roaming',
  realpath: (p) => {
    if (!exist.has(pathKey(p))) throw new Error('ENOENT');
    return p.replace(/\//g, '\\');
  },
};

/** Lượt gọi các tool qua `toolGuard` như provider thật (hook PreToolUse), phát `tool_blocked` khi bị deny. */
function toolTurn(calls: { tool: string; input: unknown }[]) {
  return async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
    let i = 0;
    for (const c of calls) {
      const id = `t${++i}`;
      yield { type: 'tool_call', id, name: c.tool, input: c.input };
      const d = input.toolGuard ? await input.toolGuard(c) : { decision: 'pass' as const };
      if (d.decision === 'deny') yield { type: 'tool_blocked', id, name: c.tool, rule: d.rule, reason: d.reason };
      else yield { type: 'tool_result', id, ok: true, summary: 'ok' };
    }
    yield* reply('xong');
  };
}

const blocked = () => ch.committed.filter((e) => e.type === 'tool_blocked').map((e) => e.payload as { tool: string; rule: string });

describe('kernel/runner — guard của lượt chat (T-06-04)', () => {
  it('AC-06-19: chat trong project, Read file ở thư mục cha (không trong readAllow) → deny, event tool_blocked; file trong project đọc được', async () => {
    ch = chatHarness({ guardHost: host });
    ch.fake.push(toolTurn([
      { tool: 'Read', input: { file_path: 'C:\\repo\\notes.md' } },
      { tool: 'Read', input: { file_path: '..\\notes.md' } },
      { tool: 'Read', input: { file_path: 'src\\app.ts' } },
      { tool: 'Write', input: { file_path: 'src\\app.ts', content: 'x' } },
    ]));
    await ch.create('xem notes', { projectId: PROJECT_ID });
    await ch.settle();
    const input = ch.fake.inputs[0];
    expect(input?.profile).toBe('read-only');
    expect(typeof input?.toolGuard).toBe('function');
    expect(blocked()).toEqual([
      expect.objectContaining({ tool: 'Read', rule: 'readScope' }),
      expect.objectContaining({ tool: 'Read', rule: 'readScope' }),
      expect.objectContaining({ tool: 'Write', rule: 'profile' }),
    ]);
  });

  it('readAllow của project mở thêm phạm vi đọc; ~/.ssh luôn bị chặn (nhạy cảm đứng trước readScope)', async () => {
    ch = chatHarness({
      guardHost: host,
      projects: [{ id: PROJECT_ID, name: 'web-shop', path: 'C:/repo/web-shop', readAllow: ['C:\\repo'] }],
    });
    ch.fake.push(toolTurn([
      { tool: 'Read', input: { file_path: 'C:\\repo\\notes.md' } },
      { tool: 'Read', input: { file_path: '~/.ssh/id_rsa' } },
    ]));
    await ch.create('a', { projectId: PROJECT_ID });
    await ch.settle();
    expect(blocked()).toEqual([expect.objectContaining({ tool: 'Read', rule: 'sensitive' })]);
  });

  it('T-06-28: lượt luôn mang denyRules sinh từ cùng bảng nhạy cảm với guard (theo home của host)', async () => {
    ch = chatHarness({ guardHost: host });
    ch.fake.push(toolTurn([]));
    await ch.create('a', { projectId: PROJECT_ID });
    await ch.settle();
    const rules = ch.fake.inputs[0]?.denyRules ?? [];
    expect(rules).toEqual(expect.arrayContaining(['Read(//c/Users/dev/.ssh/**)', 'Edit(//c/Users/dev/.ssh/**)', 'Read(~/.ssh/**)', 'Read(**/.env*)', 'Read(**/*.pem)']));
    expect(rules.some((r) => r.toLowerCase().includes('web-shop'))).toBe(false);
  });

  it('F06 R9b: chat không project → profile none, mọi tool bị chặn', async () => {
    ch = chatHarness({ guardHost: host });
    ch.fake.push(toolTurn([{ tool: 'Read', input: { file_path: 'C:\\repo\\web-shop\\a.ts' } }]));
    await ch.create('a');
    await ch.settle();
    expect(ch.fake.inputs[0]?.profile).toBe('none');
    expect(blocked()).toEqual([expect.objectContaining({ rule: 'profile' })]);
  });

  it('isWithin dùng cho phạm vi: ranh giới là dấu `\\` (web-shop2 không thuộc web-shop)', () => {
    expect(isWithin('C:\\repo\\web-shop2\\a', 'C:\\repo\\web-shop')).toBe(false);
  });
});
