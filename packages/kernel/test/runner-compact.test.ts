// T-06-05: nén tự động trong bước (R16) → event `agent_compacted`; file phiên SDK (R17): persistSession, cwd thật.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listTurnFiles, readTurn } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
let tmp: string | undefined;
afterEach(() => {
  ch?.dispose();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

describe('kernel/runner — nén & file phiên SDK (T-06-05)', () => {
  it('AC-06-26: compacted {auto, 180000, 20000, 9000} → event agent_compacted đủ 4 trường; transcript giữ mục nén; agent_turns.compactions = 1', async () => {
    ch = chatHarness();
    ch.fake.push(() => reply('xong', { before: [{ type: 'compacted', trigger: 'auto', preTokens: 180_000, postTokens: 20_000, durationMs: 9000 }] }));
    const s = await ch.create('a');
    await ch.settle();
    const ev = ch.committed.filter((e) => e.type === 'agent_compacted');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actor: 'system', sessionId: s.id, payload: { trigger: 'auto', preTokens: 180_000, postTokens: 20_000, durationMs: 9000 } });
    const items = readTurn(listTurnFiles(ch.rt.home, s.id)[0] ?? { stepRunId: '', turn: 0, file: '' }).map((e) => e.item);
    expect(items).toContainEqual({ type: 'compacted', trigger: 'auto', preTokens: 180_000, postTokens: 20_000, durationMs: 9000 });
    expect(ch.services.db.prepare('SELECT compactions AS n FROM agent_turns').all()).toEqual([{ n: 1 }]);
  });

  it('AC-06-26: compacted thiếu postTokens / durationMs → trường đó là null (vẫn đủ 4 khoá)', async () => {
    ch = chatHarness();
    ch.fake.push(() => reply('xong', { before: [{ type: 'compacted', trigger: 'manual', preTokens: 5000 }] }));
    await ch.create('a');
    await ch.settle();
    const p = ch.committed.find((e) => e.type === 'agent_compacted')?.payload;
    expect(p).toMatchObject({ trigger: 'manual', preTokens: 5000, postTokens: null, durationMs: null });
  });

  it('AC-06-27: bước read-only không phải chat → persistSession false; chat → true', async () => {
    ch = chatHarness();
    await ch.call('session.create', { workflowId: 'ticket', params: { ticket: 'WEB-1' }, projectId: PROJECT_ID });
    await ch.create('b', { projectId: PROJECT_ID });
    await ch.settle();
    const plan = ch.fake.inputs.find((i) => i.prompt === 'plan WEB-1');
    const chat = ch.fake.inputs.find((i) => i.prompt === 'b');
    expect(plan).toMatchObject({ profile: 'read-only', persistSession: false });
    expect(chat).toMatchObject({ persistSession: true });
  });

  it.skipIf(process.platform !== 'win32')('F06 R17: cwd của agent = realpath.native của thư mục project (junction → đích thật)', async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-cwd-'));
    const real = path.join(tmp, 'real project');
    fs.mkdirSync(real);
    const link = path.join(tmp, 'jn');
    fs.symlinkSync(real, link, 'junction');
    ch = chatHarness({ projects: [{ id: PROJECT_ID, name: 'web-shop', path: link, readAllow: [] }] });
    await ch.create('a', { projectId: PROJECT_ID });
    await ch.settle();
    expect(ch.fake.inputs[0]?.cwd).toBe(fs.realpathSync.native(real));
  });
});
