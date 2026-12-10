// T-04-18: profile `chat` / `none` ở engine (F04 R1, F06 R9b) — cwd = thư mục project (working tree hiện tại, không
// worktree), chỉ đọc; không project → `none`, cwd = thư mục trống của engine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentEvent, AgentRunInput } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
const dirs: string[] = [];
afterEach(() => {
  ch?.dispose();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-chat-proj-'));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'a.ts'), 'export const v = 1;\n');
  return dir;
}

/** Lượt gọi tool qua `toolGuard` như provider thật; tool `Read` được phép thì đọc file thật (tương đối với cwd). */
function toolTurn(calls: { tool: string; input: Record<string, unknown> }[], seen: string[] = []) {
  return async function* (input: AgentRunInput): AsyncIterable<AgentEvent> {
    let i = 0;
    for (const c of calls) {
      const id = `t${++i}`;
      yield { type: 'tool_call', id, name: c.tool, input: c.input };
      const d = input.toolGuard ? await input.toolGuard({ tool: c.tool, input: c.input }) : { decision: 'pass' as const };
      if (d.decision === 'deny') {
        yield { type: 'tool_blocked', id, name: c.tool, rule: d.rule, reason: d.reason };
        continue;
      }
      if (c.tool === 'Read' && typeof c.input['file_path'] === 'string') seen.push(fs.readFileSync(path.resolve(input.cwd, c.input['file_path']), 'utf8'));
      yield { type: 'tool_result', id, ok: true, summary: 'ok' };
    }
    yield* reply('xong');
  };
}

const blocked = () => ch.committed.filter((e) => e.type === 'tool_blocked').map((e) => (e.payload as { tool: string }).tool);

function projectChat(dir: string) {
  ch = chatHarness({ projects: [{ id: PROJECT_ID, name: 'web-shop', path: dir, readAllow: [] }] });
  return ch;
}

describe('kernel/runner — profile chat / none (T-04-18)', () => {
  it('AC-04-01: chat trong project → Read / Glob / Grep chạy được; mọi tool ghi và Bash bị từ chối (event tool_blocked)', async () => {
    const dir = tempProject();
    projectChat(dir);
    ch.fake.push(toolTurn([
      { tool: 'Read', input: { file_path: 'a.ts' } },
      { tool: 'Glob', input: { pattern: '**/*.ts', path: dir } },
      { tool: 'Grep', input: { pattern: 'v', path: dir } },
      { tool: 'Write', input: { file_path: 'a.ts', content: 'x' } },
      { tool: 'Edit', input: { file_path: 'a.ts', old_string: '1', new_string: '2' } },
      { tool: 'Bash', input: { command: 'echo x > a.ts' } },
    ]));
    await ch.create('hãy sửa file a.ts', { projectId: PROJECT_ID });
    await ch.settle();
    expect(ch.fake.inputs[0]?.profile).toBe('read-only');
    expect(blocked()).toEqual(['Write', 'Edit', 'Bash']);
    expect(fs.readFileSync(path.join(dir, 'a.ts'), 'utf8')).toBe('export const v = 1;\n');
  });

  it('AC-04-11: sửa a.ts chưa commit → agent đọc nội dung đã sửa (cwd = thư mục project, không worktree); file ngoài project → bị từ chối', async () => {
    const dir = tempProject();
    const outside = tempProject();
    projectChat(dir);
    fs.writeFileSync(path.join(dir, 'a.ts'), 'export const v = 2; // chưa commit\n');
    const seen: string[] = [];
    ch.fake.push(toolTurn([
      { tool: 'Read', input: { file_path: 'a.ts' } },
      { tool: 'Read', input: { file_path: path.join(outside, 'a.ts') } },
    ], seen));
    await ch.create('a.ts có gì?', { projectId: PROJECT_ID });
    await ch.settle();
    expect(ch.fake.inputs[0]?.cwd).toBe(fs.realpathSync.native(dir));
    expect(seen).toEqual(['export const v = 2; // chưa commit\n']);
    expect(blocked()).toEqual(['Read']);
    expect(ch.committed.some((e) => e.type === 'workspace_created')).toBe(false);
  });

  it('AC-04-05, AC-06-32: chat không project → profile none, cwd là thư mục trống của engine, mọi tool truy cập file bị từ chối', async () => {
    const dir = tempProject();
    projectChat(dir);
    ch.fake.push(toolTurn([
      { tool: 'Read', input: { file_path: path.join(dir, 'a.ts') } },
      { tool: 'Glob', input: { pattern: '*' } },
      { tool: 'Grep', input: { pattern: 'v' } },
    ]));
    await ch.create('xin chào');
    await ch.settle();
    const input = ch.fake.inputs[0];
    expect(input?.profile).toBe('none');
    expect(input?.cwd.startsWith(fs.realpathSync.native(ch.rt.home))).toBe(true);
    expect(fs.readdirSync(input?.cwd ?? '')).toEqual([]);
    expect(blocked()).toEqual(['Read', 'Glob', 'Grep']);
  });
});
