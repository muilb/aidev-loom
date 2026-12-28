// T-06-60: engine chết giữa lượt (bị giết, hoặc app đóng lúc lượt đang chạy) → mở lại vẫn có dòng `agent_turns` của lượt đó
// với token của các lần gọi model đã xong; chạy tiếp không cộng lại lần nữa (02 §5, F06 R4, NFR-06).
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { tempHome } from './helpers.ts';
import { FINISHED, openEngine, type RunningEngine, startHangingTurn, until } from './interrupted-engine.ts';

const engines: RunningEngine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.engine.close()));

/** Chạy engine ở tiến trình riêng tới giữa lượt rồi giết hẳn tiến trình. */
async function killMidTurn(home: string): Promise<string> {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./interrupted-engine.ts', import.meta.url)), home], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(child, 'exit');
  const [line] = (await Promise.race([
    once(createInterface(child.stdout), 'line'),
    exited.then(([code]) => Promise.reject(new Error(`engine con thoát sớm, mã ${String(code)}`))),
  ])) as [string];
  child.kill('SIGKILL');
  await exited;
  return (JSON.parse(line) as { sessionId: string }).sessionId;
}

/** App đóng lúc lượt đang chạy: engine đóng DB ngay, không chờ lượt. */
async function closeMidTurn(home: string): Promise<string> {
  const e = await startHangingTurn(home);
  e.engine.close();
  return e.sessionId;
}

const TURNS_SQL = `SELECT provider, model, sdk_session_id AS sdk, input_tokens AS i, output_tokens AS o, cache_read AS cr, cache_write AS cw,
  cost_usd_estimate AS cost, error_code AS error, ended_at >= started_at AS ended FROM agent_turns ORDER BY id`;
const INTERRUPTED = { provider: 'fake', model: 'fake-large', sdk: null, i: 300, o: 16, cr: 140, cw: 10, cost: null, error: 'aborted', ended: 1 };

describe('engine-host — lượt bị ngắt khi engine chết (T-06-60)', () => {
  it.each([
    ['engine bị giết', killMidTurn],
    ['app đóng khi lượt đang chạy', closeMidTurn],
  ])('NFR-06: %s giữa lượt → mở lại có dòng agent_turns và usage session; chạy tiếp thêm đúng một dòng', async (_name, interrupt) => {
    const home = tempHome();
    const sessionId = await interrupt(home);
    const e = openEngine(home, FINISHED);
    engines.push(e);
    const { db } = e.engine.services;
    const session = () => e.call('query', 'session.get', { sessionId });
    expect(await session()).toMatchObject({ state: 'failed', stateReason: 'interrupted', usage: { turns: 1, inputTokens: 300, outputTokens: 16, cacheReadTokens: 140, cacheWriteTokens: 10 } });
    expect(db.prepare(TURNS_SQL).all()).toEqual([INTERRUPTED]);
    expect((await e.call('query', 'providers.status', {})).items[0]?.turns.running).toBe(0);

    await e.call('command', 'session.resume', { sessionId });
    await until(async () => (await session()).state === 'waiting', 'lượt chạy lại xong');
    expect(db.prepare(TURNS_SQL).all()).toEqual([INTERRUPTED, { ...INTERRUPTED, sdk: 'fake-session', i: 300, o: 20, cr: 0, cw: 0, error: null }]);
    // Lượt chạy lại có số thứ tự riêng nên không ghi nối vào transcript của lượt bị ngắt.
    expect(db.prepare('SELECT COUNT(DISTINCT transcript_path) AS files FROM agent_turns').get()).toEqual({ files: 2 });
    expect((await session()).usage).toMatchObject({ turns: 2, inputTokens: 600, outputTokens: 36, cacheReadTokens: 140 });
  }, 60_000);
});
