// AC-12-36 (T-16-12): bộ ghi tin trả lời của bản E2E — ghi đủ, không đổi tin, tắt thì không bọc gì.
import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it } from 'vitest';
import type { BridgeOptions } from '../src/main/bridge.ts';
import { E2E_GLOBAL, type E2eHooks, e2eIpcMain, installE2eHooks } from '../src/main/e2e-hooks.ts';

type IpcMain = BridgeOptions['ipcMain'];
type Handler = Parameters<IpcMain['handle']>[1];

function fakeIpc() {
  const handlers = new Map<string, Handler>();
  const real = { handle: (c: string, h: Handler) => void handlers.set(c, h), on: () => real } as unknown as IpcMain;
  return { real, invoke: (c: string, ...args: unknown[]): unknown => handlers.get(c)?.({} as IpcMainInvokeEvent, ...args) };
}

const recorded = () => {
  installE2eHooks({} as never, {} as never, '', {} as never);
  return ((globalThis as Record<string, unknown>)[E2E_GLOBAL] as E2eHooks).replies();
};

describe('e2eIpcMain', () => {
  it('AC-12-36: ghi kênh và nội dung mọi tin trả lời, kể cả dữ liệu nhị phân ở dạng hex; tin tới giao diện giữ nguyên', async () => {
    const { real, invoke } = fakeIpc();
    const ipc = e2eIpcMain(real, { AIDEV_E2E_RECORD_REPLIES: '1' });
    const reply = { ok: true, output: { bytes: Buffer.from('5e5e', 'hex'), view: new Uint8Array([0xc0, 0xde]) } };
    ipc.handle('aidev:call', async (_e, name: unknown) => (name === 'x' ? reply : null));
    ipc.handle('aidev:none', () => undefined);
    expect(await invoke('aidev:call', 'x')).toBe(reply);
    expect(await invoke('aidev:none')).toBeUndefined();
    expect(recorded()).toEqual(['aidev:call {"reply":{"ok":true,"output":{"bytes":"5e5e","view":"c0de"}}}', 'aidev:none {}']);
  });

  it('không đặt biến → trả đúng ipcMain thật, không bọc', () => {
    const { real } = fakeIpc();
    expect(e2eIpcMain(real, {})).toBe(real);
  });
});
