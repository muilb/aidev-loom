import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { MIGRATIONS, openStore } from '@aidev/adapter-store';
import { createEngineClient, type EngineStatus, EngineStatusSchema } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  type ElectronPortLike, electronPortTransport, headlessKeyring, HeadlessError, type ParentPortLike, runUtilityProcess, type UtilityOptions,
  startHeadless,
} from '../src/index.ts';
import { flush, manualTimers, tempHome } from './helpers.ts';

const KEY = 'cd'.repeat(32);

/** Cặp MessagePortMain giả: message tới dạng `{ data }`, bất đồng bộ. */
function electronPair(): [ElectronPortLike, ElectronPortLike] {
  const make = () => {
    const ls = new Set<(e: { data: unknown }) => void>();
    let peer: typeof ls;
    const port: ElectronPortLike & { bind(p: typeof ls): void; ls: typeof ls } = {
      ls,
      bind: (p) => (peer = p),
      postMessage: (m) => queueMicrotask(() => peer.forEach((l) => l({ data: structuredClone(m) }))),
      on: (_e, l) => ls.add(l),
      off: (_e, l) => ls.delete(l),
      start: () => {},
    };
    return port;
  };
  const a = make();
  const b = make();
  a.bind(b.ls);
  b.bind(a.ls);
  return [a, b];
}

function fakeParent() {
  let listener: ((e: { data: unknown; ports?: readonly ElectronPortLike[] }) => void) | null = null;
  const statuses: EngineStatus[] = [];
  const parent: ParentPortLike = {
    on: (_e, l) => (listener = l),
    postMessage: (m) => statuses.push(EngineStatusSchema.parse(m)),
  };
  return { parent, statuses, send: (data: unknown, ports?: ElectronPortLike[]) => listener?.({ data, ports }) };
}

const init = (aidevHome: string, keyring: unknown = null) => ({
  type: 'init', aidevHome, isPackaged: false, resourcesPath: 'C:\\Program Files\\aidev\\resources', forkedAt: Date.now(), keyring,
});

describe('engine-host utilityProcess (parentPort + MessagePort)', () => {
  it('M0: init (kèm systemLanguages) + MessagePort → ready; ping qua port; xoay khoá → audit; shutdown → stopped', async () => {
    const { parent, statuses, send } = fakeParent();
    const exits: number[] = [];
    runUtilityProcess(parent, { exit: (c) => exits.push(c), engine: { dbFile: ':memory:' } });
    const [enginePort, mainPort] = electronPair();
    const ring1 = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: KEY }] };
    send({ ...init(tempHome(), ring1), systemLanguages: ['ja-JP', 'vi-VN'] }, [enginePort]);
    await vi.waitFor(() => expect(statuses[0]).toMatchObject({ type: 'ready', apiVersion: 1, audit: 'ok', pid: process.pid }));
    const client = createEngineClient(electronPortTransport(mainPort) as never);
    await expect(client.call('ping', {})).resolves.toEqual({ pong: true, apiVersion: 1 });
    send({ type: 'keyring', keyring: null });
    await vi.waitFor(() => expect(statuses[1]).toEqual({ type: 'audit', audit: 'no_safe_storage' }));
    send({ type: 'bogus' });
    send({ type: 'shutdown' });
    await vi.waitFor(() => expect(statuses.at(-1)).toEqual({ type: 'stopped' }));
    expect(exits).toEqual([0]);
  });

  it('T-04-07: init chờ tạo provider; shutdown tới trong lúc khởi động → xử lý sau ready, đúng thứ tự', async () => {
    const { parent, statuses, send } = fakeParent();
    const exits: number[] = [];
    runUtilityProcess(parent, { exit: (c) => exits.push(c), engine: { dbFile: ':memory:', git: null } });
    send(init(tempHome()), [electronPair()[0]]);
    send({ type: 'shutdown' });
    await vi.waitFor(() => expect(statuses.map((s) => s.type)).toEqual(['ready', 'stopped']));
    expect(exits).toEqual([0]);
  });

  it('AC-13-09: init không có keyring → ready kèm audit unavailable (UI báo lỗi khoá audit)', async () => {
    const { parent, statuses, send } = fakeParent();
    runUtilityProcess(parent, { engine: { dbFile: ':memory:' } });
    send(init(tempHome()), [electronPair()[0]]);
    await vi.waitFor(() => expect(statuses).toEqual([expect.objectContaining({ type: 'ready', audit: 'no_safe_storage' })]));
  });

  it('init sai / thiếu port / store lỗi → fatal có mã, không lộ secret', async () => {
    const a = fakeParent();
    runUtilityProcess(a.parent);
    a.send({ type: 'init' }, []);
    await vi.waitFor(() => expect(a.statuses).toEqual([{ type: 'fatal', code: 'invalid_init', message: expect.any(String) }]));
    const b = fakeParent();
    runUtilityProcess(b.parent);
    const home = tempHome();
    fs.mkdirSync(path.join(home, 'aidev.db'));
    b.send(init(home), [electronPair()[0]]);
    await vi.waitFor(() => expect(b.statuses[0]).toMatchObject({ type: 'fatal', code: 'store_open_failed' }));
  });

  it('AC-16-30, AC-16-31: dữ liệu cấu trúc cũ → chép vào `backup` rồi mới nâng; không chép được thì vẫn `ready` và báo `oldDataNotKept`', async () => {
    const start = async (home: string) => {
      const { parent, statuses, send } = fakeParent();
      const errors: unknown[] = [];
      runUtilityProcess(parent, { engine: { git: null }, exit: () => undefined, onError: (e) => errors.push(e) });
      send(init(home), [electronPair()[0]]);
      await vi.waitFor(() => expect(statuses.map((s) => s.type)).toContain('ready'));
      send({ type: 'shutdown' });
      await vi.waitFor(() => expect(statuses.at(-1)?.type).toBe('stopped'));
      return { types: statuses.map((s) => s.type), ready: statuses.find((s) => s.type === 'ready'), errors };
    };
    const [kept, notKept, slow] = [tempHome(), tempHome(), tempHome()];
    for (const home of [kept, notKept, slow]) openStore(path.join(home, 'aidev.db'), MIGRATIONS.slice(0, 16)).close();
    expect((await start(kept)).ready).not.toHaveProperty('oldDataNotKept');
    expect(fs.readdirSync(path.join(kept, 'backup'))).toEqual([expect.stringMatching(/^aidev-v16-.*Z\.db$/)]);

    fs.writeFileSync(path.join(notKept, 'backup'), 'không phải thư mục');
    const first = await start(notKept);
    expect([first.ready, first.errors.length]).toEqual([expect.objectContaining({ oldDataNotKept: true }), expect.any(Number)]);
    expect(first.errors.length).toBeGreaterThan(0);
    expect((await start(notKept)).ready).not.toHaveProperty('oldDataNotKept');

    // Có chép → báo một lần, ngay trước khi chép; lần mở sau không phải chép thì không báo. Đếm 2 giây là việc của main.
    expect((await start(slow)).types).toEqual(['copying_old_data', 'ready', 'stopped']);
    expect((await start(slow)).types).toEqual(['ready', 'stopped']);
  });

  it('F16 R32: chép chặn cả tiến trình engine (SQLite, ghi xuống đĩa) → vẫn báo main trước khi chặn, để main tự đếm 2 giây', async () => {
    const { parent, statuses, send } = fakeParent();
    const seen: string[] = [];
    let turned = false;
    const blocking: UtilityOptions['keepOldData'] = async (o) => {
      setImmediate(() => (turned = true));
      await o.onCopyStart?.();
      // Đã nhường một lượt cho vòng sự kiện: tin không còn nằm chờ khi việc chép bắt đầu chặn.
      seen.push(...statuses.map((s) => s.type), ...(turned ? ['turned'] : []));
      const t = Date.now();
      while (Date.now() - t < 300); // chép chặn tiến trình: không hẹn giờ nào của engine chạy được
      return 'made';
    };
    runUtilityProcess(parent, { engine: { git: null }, exit: () => undefined, keepOldData: blocking });
    send(init(tempHome()), [electronPair()[0]]);
    await vi.waitFor(() => expect(statuses.map((s) => s.type)).toContain('ready'));
    expect([seen, statuses.map((s) => s.type)]).toEqual([['copying_old_data', 'turned'], ['copying_old_data', 'ready']]);
  });

  it('T-06-41: env E2E sai (kịch bản provider giả không có) → fatal lúc khởi động, không chạy tiếp với provider khác', async () => {
    vi.stubEnv('AIDEV_E2E_FAKE_SCRIPT', path.join(tempHome(), 'không-có.yaml'));
    try {
      const { parent, statuses, send } = fakeParent();
      runUtilityProcess(parent, { engine: { dbFile: ':memory:', git: null } });
      send(init(tempHome()), [electronPair()[0]]);
      await vi.waitFor(() => expect(statuses).toEqual([{ type: 'fatal', code: 'engine_start_failed', message: expect.stringContaining('AIDEV_E2E_FAKE_SCRIPT') }]));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('engine-host headless (stdio, ADR-007 Quyết định 8)', () => {
  it('AC-13-09: thiếu AIDEV_AUDIT_KEY_HEX → không ghi event; khoá sai / thư mục app desktop → từ chối, không lộ giá trị', () => {
    const home = tempHome();
    expect(headlessKeyring(home, {})).toBeNull();
    const ring = headlessKeyring(home, { AIDEV_AUDIT_KEY_HEX: KEY.toUpperCase() });
    expect(ring?.activeKeyId).toMatch(/^env-[0-9a-f]{12}$/);
    expect(ring?.keys).toEqual([{ id: ring?.activeKeyId, keyHex: KEY }]);
    const bad = 'zz-secret-value';
    expect(() => headlessKeyring(home, { AIDEV_AUDIT_KEY_HEX: bad })).toThrow(HeadlessError);
    try {
      headlessKeyring(home, { AIDEV_AUDIT_KEY_HEX: bad });
    } catch (e) {
      expect((e as Error).message).not.toContain(bad);
    }
    fs.writeFileSync(path.join(home, 'audit-keys.json'), '{}');
    expect(() => headlessKeyring(home, { AIDEV_AUDIT_KEY_HEX: KEY })).toThrow(/desktop|audit-keys/);
  });

  it('M0: NDJSON trên stdio (CRLF, dòng rỗng, dòng rác), đóng stdin → engine đóng', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const errors: unknown[] = [];
    const { done } = await startHeadless({
      aidevHome: tempHome(), env: { AIDEV_AUDIT_KEY_HEX: KEY }, input, output, onError: (e) => errors.push(e),
      // Đồng hồ đứng yên: push đang gộp chỉ ra được nhờ bước tắt.
      engine: { dbFile: ':memory:', timers: manualTimers() },
    });
    let text = '';
    output.on('data', (c: Buffer) => (text += c.toString('utf8')));
    input.write('{"apiVersion":1,"id":"a","kind":"query","na');
    input.write('me":"ping","input":{}}\r\n\n không-json\n');
    input.end('{"apiVersion":1,"id":"b","kind":"query","name":"ping","input":{}}');
    await done;
    await flush();
    const lines = text.trim().split('\n').map((l) => JSON.parse(l) as { id: string; ok: boolean; kind?: string; topic: string });
    const pushed = lines.filter((l) => l.kind === 'push');
    expect(lines.slice(0, 2).map((l) => [l.id, l.ok])).toEqual([['a', true], ['b', true]]);
    // Client đóng stdin ngay sau lệnh cuối vẫn nhận đủ, trả lời trước, push sau.
    expect(pushed.map((l) => l.topic).sort()).toEqual(['approvals', 'slots']);
    expect(lines).toHaveLength(4);
    expect(errors).toHaveLength(1);
  });
});
