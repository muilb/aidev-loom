// T-17-15 (F17 R31): cổng khoá trạm phía engine khi main trả lời muộn hoặc không trả lời.
import fs from 'node:fs';
import path from 'node:path';
import { DeviceKeySchema, type StationKeyRequest } from '@aidev/contracts';
import { unzip } from '@aidev/kernel/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ParentPortLike, runUtilityProcess, STATION_KEY_TIMEOUT_MS, type StationKeyPort, stationKeyChannel } from '../src/index.ts';
import { joinedHome, tempHome } from './helpers.ts';

const KEY = `aidst_${'ab'.repeat(32)}`;
const OLD = `aidst_${'cd'.repeat(32)}`;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(initial: string | null = null) {
  const sent: StationKeyRequest[] = [];
  const port = stationKeyChannel(initial, (m) => sent.push(m));
  const ok = (i: number): void => port.onResult({ type: 'station_key', requestId: sent[i]?.requestId ?? '', ok: true });
  return { port, sent, ok };
}

describe('T-17-15 — cổng khoá trạm của engine', () => {
  it('main không trả lời → báo không cất được và xin xoá; trả lời muộn không đưa khoá vào dùng', async () => {
    const { port, sent, ok } = setup();
    const saving = port.save(KEY);
    await vi.advanceTimersByTimeAsync(STATION_KEY_TIMEOUT_MS);
    await expect(saving).resolves.toEqual({ ok: false, reason: 'write_failed' });
    expect(sent.map((m) => m.key)).toEqual([KEY, null]);
    ok(0);
    expect(port.current()).toBeNull();
  });

  it('main không trả lời khi đang có khoá cũ → giữ khoá cũ, cả trên đĩa; đã xoá sau đó thì không đưa khoá nào trở lại', async () => {
    const [kept, left] = [setup(OLD), setup(OLD)];
    const saving = [kept.port.save(KEY), left.port.save(KEY)];
    void left.port.clear();
    await vi.advanceTimersByTimeAsync(STATION_KEY_TIMEOUT_MS);
    await Promise.all(saving);
    expect([kept.sent.map((m) => m.key), kept.port.current()]).toEqual([[KEY, OLD], OLD]);
    expect([left.sent.map((m) => m.key), left.port.current()]).toEqual([[KEY, null], null]);
  });

  it('thử cất → báo đúng kết quả, không đổi khoá đang dùng, không để lại khoá thử', async () => {
    const [none, joined] = [setup(), setup(KEY)];
    const checks = [none.port.check(), joined.port.check()];
    none.port.onResult({ type: 'station_key', requestId: none.sent[0]?.requestId ?? '', ok: false, reason: 'no_safe_storage' });
    joined.ok(0);
    await vi.waitFor(() => expect(none.sent).toHaveLength(2));
    none.ok(1);
    await expect(Promise.all(checks)).resolves.toEqual([{ ok: false, reason: 'no_safe_storage' }, { ok: true }]);
    expect(none.sent[0]).toEqual({ type: 'station_key', requestId: expect.any(String), key: DeviceKeySchema.parse(none.sent[0]?.key) });
    expect([none.sent[1]?.key, none.port.current(), joined.sent.map((m) => m.key), joined.port.current()]).toEqual([null, null, [KEY], KEY]);
  });

  it('xoá trong lúc đang cất → kết quả cất tới sau không đưa khoá trở lại', async () => {
    const { port, ok } = setup();
    const both = [port.save(KEY), port.clear()];
    [0, 1].forEach(ok);
    await Promise.all(both);
    expect(port.current()).toBeNull();
  });

  it('AC-17-16: engine chạy với khoá trạm → khoá không nằm trong env, thư mục dữ liệu (cả aidev.db) hay gói chẩn đoán', async () => {
    vi.useRealTimers();
    const [home, out] = [joinedHome(), tempHome()];
    let deliver: Parameters<ParentPortLike['on']>[1] = () => undefined;
    let port: StationKeyPort | undefined;
    const errors: unknown[] = [];
    const engine = runUtilityProcess({ on: (_e, l) => (deliver = l), postMessage: () => undefined }, { onStationKey: (p) => (port = p), onError: (e) => errors.push(String(e)) });
    const link = { on: () => undefined, off: () => undefined, start: () => undefined, postMessage: () => undefined };
    deliver({ data: { type: 'init', aidevHome: home, isPackaged: false, resourcesPath: home, forkedAt: 1, keyring: null, stationKey: KEY }, ports: [link] });
    await vi.waitFor(() => expect([Boolean(engine()), port?.current()]).toEqual([true, KEY]));
    const res = (await engine()?.dispatch({ apiVersion: 1, id: 'd', kind: 'command', name: 'diagnostics.export', input: { targetDir: out } } as never)) as { output: { path: string } };
    const zip = [...unzip(fs.readFileSync(res.output.path)).values()];
    deliver({ data: { type: 'shutdown' } });
    const files = fs.readdirSync(home, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    expect(files.map((f) => f.name)).toContain('aidev.db');
    const seen = [...zip, ...files.map((f) => fs.readFileSync(path.join(f.parentPath, f.name)))].map((b) => b.toString('latin1'));
    expect([...seen, JSON.stringify(process.env), JSON.stringify(errors)].filter((t) => t.includes(KEY))).toEqual([]);
  });
});
