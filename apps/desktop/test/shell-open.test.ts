// T-01-12: `window.aidev.shell` (F01 plan §4, Q4) — renderer không tin cậy: URL kiểm ở main, đường dẫn worktree do main suy.
// Không test nào mở trình duyệt / Explorer thật: `ShellOpener` luôn là bản ghi lại.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApiFailure, apiError } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBridge } from '../src/main/bridge.ts';
import { type ShellOpener, createShellBridge, externalUrl } from '../src/main/shell-open.ts';
import { IPC } from '../src/shared/ipc.ts';
import { readyConnection } from './fake-connection.ts';

const S1 = '01J0000000000000000000000A';
const APP = 'aidev://app/index.html';

let home: string;
beforeEach(() => void (home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev shell '))));
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function setup(session: { git?: object | null } | ApiFailure = { git: {} }) {
  const opener = {
    openExternal: vi.fn<ShellOpener['openExternal']>(async () => undefined),
    openPath: vi.fn<ShellOpener['openPath']>(async () => ''),
  };
  const call = vi.fn(async (_name: string, _input: unknown) => {
    if (session instanceof ApiFailure) throw session;
    return session;
  });
  const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
  const log = vi.fn();
  installBridge({
    ipcMain: { handle: (ch: string, h: never) => void handlers.set(ch, h), on: () => undefined } as never,
    engine: { call: vi.fn(), subscribe: () => () => undefined, state: () => 'ready' as const },
    pickFolder: async () => null,
    audit: { state: vi.fn(), rotateKey: vi.fn(), resetKey: vi.fn() },
    openSession: () => true,
    openProject: () => true, projectDrafts: () => 0, onCommand: () => undefined, focusMain: () => true,
    shell: createShellBridge({ engine: { call } as never, aidevHome: home, licensesDir: path.join(home, 'licenses'), opener }),
    connection: readyConnection, broadcast: () => undefined,
    log,
  });
  const invoke = (channel: string, arg: unknown, url = APP) =>
    handlers.get(channel)?.({ sender: { id: 1 }, senderFrame: { url } }, arg) as Promise<unknown>;
  return { opener, call, log, invoke };
}
const worktree = () => path.join(home, 'worktrees', S1);
const makeWorktree = () => fs.mkdirSync(worktree(), { recursive: true });

describe('T-01-12 — openExternal chỉ mở https', () => {
  it('AC-01-13: URL https của PR được mở nguyên vẹn', async () => {
    const { invoke, opener } = setup();
    const url = 'https://github.com/org/repo/pull/12?a=1&b=2#files';
    expect(await invoke(IPC.openExternal, url)).toEqual({ ok: true, output: undefined });
    expect(opener.openExternal.mock.calls).toEqual([[url]]);
  });

  it.each([
    'http://github.com/a', 'file:///C:/Windows/System32/calc.exe', 'file://server/share', 'javascript:alert(1)',
    'ms-settings:privacy', 'data:text/html,x', 'aidev://app/index.html', '\\\\server\\share', '//server/share', 'C:\\Windows', 'calc.exe', '',
    // `new URL` nhận các dạng dưới và tự sửa thành một địa chỉ https khác chuỗi đã hiện.
    'https:github.com/a', 'https:\\\\github.com\\a', 'https://github.com\\@evil.example/', ' https://github.com/a',
    'https://github.com/a\n', 'https://git\thub.com/a', 'https://github.com/a b', 'https://github.com/\u0000',
    // Thông tin đăng nhập trong URL.
    'https://github.com@evil.example/', `https://${'user'}:x@github.com/`, 'https://:x@github.com/',
    'https://', 'https://[bad/', `https://github.com/${'a'.repeat(2000)}`,
  ])('AC-01-13: từ chối %j', async (url) => {
    const { invoke, opener } = setup();
    expect(await invoke(IPC.openExternal, url)).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'url_not_allowed' } });
    expect(opener.openExternal).not.toHaveBeenCalled();
  });

  it('T-01-12: đối số không phải chuỗi bị từ chối (kể cả object có toString)', () => {
    for (const raw of [undefined, null, 1, ['https://a.example/'], { toString: () => 'https://a.example/' }]) expect(externalUrl(raw)).toBeNull();
  });

  it('T-01-12: hệ điều hành báo lỗi → internal open_failed, không lộ URL trong lỗi', async () => {
    const { invoke, opener } = setup();
    opener.openExternal.mockRejectedValueOnce(new Error('không mở được https://github.com/?q=bi-mat'));
    const res = await invoke(IPC.openExternal, 'https://github.com/?q=bi-mat');
    expect(res).toMatchObject({ ok: false, error: { code: 'internal', reason: 'open_failed' } });
    expect(JSON.stringify(res)).not.toContain('bi-mat');
  });
});

describe('T-01-12 — openSessionFolder: main tự suy đường dẫn', () => {
  it('T-01-12: hỏi session.get rồi mở <AIDEV_HOME>/worktrees/<sessionId>', async () => {
    const { invoke, opener, call } = setup();
    makeWorktree();
    expect(await invoke(IPC.openSessionFolder, S1)).toEqual({ ok: true, output: undefined });
    expect(call.mock.calls).toEqual([['session.get', { sessionId: S1 }]]);
    expect(opener.openPath.mock.calls).toEqual([[worktree()]]);
  });

  it('T-01-12: đường dẫn / dữ liệu khác ULID từ renderer → từ chối, không hỏi engine, không mở', async () => {
    const { invoke, opener, call } = setup();
    for (const raw of ['C:\\Windows', '..\\..', `../worktrees/${S1}`, `${S1}\\..`, '\\\\server\\share', '', null, { path: 'C:\\' }]) {
      expect(await invoke(IPC.openSessionFolder, raw)).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'session_id' } });
    }
    expect(call).not.toHaveBeenCalled();
    expect(opener.openPath).not.toHaveBeenCalled();
  });

  it('T-01-12: worktree đã dọn → not_found worktree_missing', async () => {
    const { invoke, opener } = setup();
    expect(await invoke(IPC.openSessionFolder, S1)).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'worktree_missing' } });
    expect(opener.openPath).not.toHaveBeenCalled();
  });

  it('T-01-12: session không có worktree (git null / vắng) → no_worktree dù thư mục trùng tên tồn tại; lỗi session.get giữ nguyên', async () => {
    makeWorktree();
    for (const s of [{ git: null }, {}]) {
      const { invoke, opener } = setup(s);
      expect(await invoke(IPC.openSessionFolder, S1)).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'no_worktree' } });
      expect(opener.openPath).not.toHaveBeenCalled();
    }
    const err = apiError('not_found', 'Không có session', { reason: 'session' });
    const { invoke, opener } = setup(new ApiFailure(err));
    expect(await invoke(IPC.openSessionFolder, S1)).toEqual({ ok: false, error: err });
    expect(opener.openPath).not.toHaveBeenCalled();
  });

  it('T-01-12: tệp hoặc junction thế chỗ worktree → từ chối, không đi theo', async () => {
    const { invoke, opener } = setup();
    fs.mkdirSync(path.join(home, 'worktrees'));
    const other = path.join(home, 'noi khac');
    fs.mkdirSync(other);
    fs.symlinkSync(other, worktree(), 'junction');
    const invalid = { ok: false, error: { code: 'conflict', reason: 'worktree_invalid' } };
    expect(await invoke(IPC.openSessionFolder, S1)).toMatchObject(invalid);
    fs.unlinkSync(worktree());
    fs.writeFileSync(worktree(), 'x');
    expect(await invoke(IPC.openSessionFolder, S1)).toMatchObject(invalid);
    expect(opener.openPath).not.toHaveBeenCalled();
  });

  it('T-01-12: openPath trả lý do → open_failed, không lộ đường dẫn', async () => {
    const { invoke, opener } = setup();
    makeWorktree();
    opener.openPath.mockResolvedValueOnce(`Failed to open ${worktree()}`);
    const res = await invoke(IPC.openSessionFolder, S1);
    expect(res).toMatchObject({ ok: false, error: { code: 'internal', reason: 'open_failed' } });
    expect(JSON.stringify(res)).not.toContain('worktrees');
  });
});

it('T-16-59: openLicenses mở đúng thư mục giấy phép của bản cài, bỏ qua mọi đối số; hệ điều hành không mở được → open_failed', async () => {
  const { invoke, opener, call } = setup();
  expect(await invoke(IPC.openLicenses, 'C:\\Windows')).toEqual({ ok: true, output: undefined });
  expect(opener.openPath.mock.calls).toEqual([[path.join(home, 'licenses')]]);
  opener.openPath.mockResolvedValueOnce('Failed to open path');
  expect(await invoke(IPC.openLicenses, undefined)).toMatchObject({ ok: false, error: { code: 'internal', reason: 'open_failed' } });
  expect(call).not.toHaveBeenCalled();
});

it('T-01-12: IPC shell từ sender ngoài aidev://app bị từ chối, có log, không mở gì (01 §6.4)', async () => {
  const { invoke, opener, call, log } = setup();
  makeWorktree();
  for (const [ch, arg] of [[IPC.openExternal, 'https://github.com/'], [IPC.openSessionFolder, S1], [IPC.openLicenses, undefined]] as const) {
    expect(await invoke(ch, arg, 'https://evil.example/')).toMatchObject({ ok: false, error: { reason: 'untrusted_sender' } });
    expect(log).toHaveBeenCalledWith('bridge:untrusted-sender', { channel: ch });
  }
  expect(call).not.toHaveBeenCalled();
  expect(opener.openExternal).not.toHaveBeenCalled();
  expect(opener.openPath).not.toHaveBeenCalled();
});

it('T-01-12: preload lộ `shell` gồm đúng ba hàm, chỉ chuyển đối số cần tới đúng kênh', async () => {
  const invoke = vi.fn(async () => ({ ok: true }));
  const exposed: { shell?: Record<string, (...a: unknown[]) => unknown> } = {};
  vi.doMock('electron', () => ({
    contextBridge: { exposeInMainWorld: (_k: string, v: object) => void Object.assign(exposed, v) },
    ipcRenderer: { on: vi.fn(), send: vi.fn(), invoke },
  }));
  try {
    await import('../src/preload/index.ts');
    expect(Object.keys(exposed.shell ?? {})).toEqual(['openExternal', 'openSessionFolder', 'openLicenses']);
    await exposed.shell?.['openExternal']?.('https://a.example/', 'thừa');
    await exposed.shell?.['openSessionFolder']?.(S1, 'C:\\Windows');
    await exposed.shell?.['openLicenses']?.('C:\\Windows');
    expect(invoke.mock.calls).toEqual([[IPC.openExternal, 'https://a.example/'], [IPC.openSessionFolder, S1], [IPC.openLicenses]]);
  } finally {
    vi.doUnmock('electron');
  }
});
