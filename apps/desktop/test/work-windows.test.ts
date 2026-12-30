// T-16-40: cửa sổ làm việc — chính và theo project (F16 §4.9, R23–R28), phần quyết định của main.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBridge } from '../src/main/bridge.ts';
import { isAppUrl } from '../src/main/renderer-protocol.ts';
import { type WorkWindow, changedBy, createWorkWindows, projectWindowUrl } from '../src/main/work-windows.ts';
import { IPC } from '../src/shared/ipc.ts';
import { readyConnection } from './fake-connection.ts';

const A = '01J0000000000000000000000A';
const B = '01J0000000000000000000000B';
const S = '01J0000000000000000000000S';
/** Id webContents của cửa sổ chính trong `setup`; cửa sổ project là 2, 3… */
const MAIN = 1;

class FakeWin implements WorkWindow {
  shown = true;
  dead = false;
  sent: unknown[] = [];
  private readonly on_ = new Map<string, ((e: never) => void)[]>();
  readonly webContents = { send: (_ch: string, target: unknown) => void this.sent.push(target), isDestroyed: () => this.dead };
  title: string;
  readonly url: string;
  constructor(title: string, url = '') {
    this.title = title;
    this.url = url;
  }
  on(event: string, cb: (e: never) => void): void {
    this.on_.set(event, [...(this.on_.get(event) ?? []), cb]);
  }
  emit(event: string, e?: unknown): void {
    for (const cb of this.on_.get(event) ?? []) cb(e as never);
  }
  isDestroyed = () => this.dead;
  isMinimized = () => false;
  restore = () => undefined;
  show = () => void (this.shown = true);
  hide = () => void (this.shown = false);
  focus = () => this.emit('focus');
  setTitle = (t: string) => void (this.title = t);
  destroy(): void {
    this.dead = true;
    this.shown = false;
    this.emit('closed');
  }
  /** Người dùng bấm ✕. */
  close(): void {
    let prevented = false;
    this.emit('close', { preventDefault: () => (prevented = true) });
    if (!prevented) this.destroy();
  }
}

function setup(opts: { saved?: Record<string, { open: boolean }>; projects?: Record<string, string> } = {}) {
  const projects = new Map(Object.entries(opts.projects ?? { [A]: 'web-shop', [B]: 'api-server' }));
  const patches: unknown[] = [];
  const made: FakeWin[] = [];
  const drafts = new Map<FakeWin, number>();
  /** Phần theo id project trong số đó. */
  const partial = new Map<FakeWin, Record<string, number>>();
  const ask = vi.fn((_w: FakeWin): Promise<boolean> => Promise.resolve(false));
  const state = { quitting: false, lastClose: 0, raised: 0, errors: [] as unknown[] };
  const call = async (name: string, input: unknown): Promise<unknown> => {
    if (name === 'projects.list') return { items: [...projects].map(([id, n]) => ({ project: { id, name: n } })) };
    if (name === 'settings.get') return { ui: { projectWindows: opts.saved } };
    if (name === 'settings.update') return void patches.push((input as { ui: { projectWindows: unknown } }).ui.projectWindows);
    throw new Error(name);
  };
  const ww = createWorkWindows<FakeWin>({
    engine: { call } as never,
    create(url, title) {
      const w = new FakeWin(title, url);
      made.push(w);
      return w;
    },
    quitting: () => state.quitting,
    onLastClose: () => (state.lastClose++, state.quitting),
    onRaised: () => void state.raised++,
    drafts: (w) => drafts.get(w) ?? 0,
    projectDrafts: (w, id) => partial.get(w)?.[id] ?? 0,
    idOf: (w) => (w === main ? MAIN : made.indexOf(w) + 2),
    confirmDiscard: ask,
    navigateChannel: IPC.navigate,
    onError: (e) => void state.errors.push(e),
  });
  const main = new FakeWin('aidev');
  ww.attachMain(main);
  const openA = async (): Promise<FakeWin> => {
    ww.openProject(A);
    await vi.waitFor(() => expect(made.some((w) => w.url.includes(A) && !w.dead)).toBe(true));
    return made.findLast((w) => w.url.includes(A)) as FakeWin;
  };
  return { ww, main, made, patches, projects, state, openA, drafts, partial, ask };
}

afterEach(() => vi.restoreAllMocks());

describe('T-16-40 — mở cửa sổ project (F16 R23, R25)', () => {
  it('AC-16-19: mở → trang của project, tên trên tiêu đề, ghi đang mở; mở lại thì đưa lên trước, không có cửa sổ thứ hai', async () => {
    const t = setup();
    const url = projectWindowUrl(A);
    expect(url).toBe(`aidev://app/index.html?window=project&projectId=${A}`);
    expect(isAppUrl(url)).toBe(true);
    // Bấm hai lần liền nhau khi cửa sổ chưa kịp tạo.
    expect(t.ww.openProject(A)).toBe(true);
    const win = await t.openA();
    expect([win.url, win.title]).toEqual([url, 'web-shop — aidev']);
    t.main.focus();
    t.ww.openProject(A);
    expect(t.ww.current()).toBe(win);
    expect(t.made).toHaveLength(1);
    expect(t.patches).toEqual([{ [A]: { open: true } }]);
  });

  it('id sai dạng → từ chối; project không có trong danh sách → không mở, không ghi', async () => {
    const t = setup({ projects: {} });
    for (const bad of ['', '../x', 42, null]) expect(t.ww.openProject(bad)).toBe(false);
    expect(t.ww.openProject(A)).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect([t.made, t.patches, t.state.errors]).toEqual([[], [], []]);
  });

  it('AC-16-20: khởi động mở lại đúng cửa sổ đang mở lúc thoát; cửa sổ đã tự đóng thì không; project đã gỡ thì xoá mục', async () => {
    const gone = '01J0000000000000000000000C';
    const t = setup({ saved: { [A]: { open: true }, [B]: { open: false }, [gone]: { open: true } } });
    await t.ww.restore();
    expect(t.made.map((w) => w.title)).toEqual(['web-shop — aidev']);
    expect(t.patches).toEqual([{ [gone]: null }]);
  });

  it('đổi tên project → tiêu đề đổi theo', async () => {
    const t = setup();
    const win = await t.openA();
    t.projects.set(A, 'web-shop-2');
    t.ww.onCommand('project.update', { projectId: A });
    await vi.waitFor(() => expect(win.title).toBe('web-shop-2 — aidev'));
  });
});

describe('T-16-40 — đóng (F16 R27, R28)', () => {
  it('AC-16-22: còn cửa sổ khác hiện → chỉ đóng cửa sổ đó, không hỏi lifecycle; cửa sổ chính thì ẩn', async () => {
    const t = setup();
    const win = await t.openA();
    t.main.close();
    expect([t.main.dead, t.main.shown, t.state.lastClose]).toEqual([false, false, 0]);
    expect(t.ww.current()).toBe(win);
    // Cửa sổ chính đang ẩn không tính → cửa sổ project là cuối cùng.
    win.close();
    expect([win.dead, t.state.lastClose]).toEqual([false, 1]);
  });

  it('AC-16-22: đóng cửa sổ project khi cửa sổ chính còn hiện → đóng hẳn, ghi đã đóng', async () => {
    const t = setup();
    (await t.openA()).close();
    expect(t.patches.at(-1)).toEqual({ [A]: { open: false } });
    expect([t.ww.all(), t.state.lastClose]).toEqual([[t.main], 0]);
  });

  it('hai cửa sổ đóng sát nhau: cửa sổ sau là cuối cùng dù cửa sổ trước chưa báo closed', async () => {
    const t = setup();
    const win = await t.openA();
    // Electron phát `close` rồi mới phát `closed` ở nhịp sau.
    win.emit('close', { preventDefault: () => undefined });
    t.main.close();
    expect(t.state.lastClose).toBe(1);
  });

  it('R27: thu xuống khay rồi mở lại → cửa sổ đóng sau cùng; vẫn tính là đang mở', async () => {
    const t = setup();
    const win = await t.openA();
    t.main.close();
    win.close();
    expect(t.ww.hideLast()).toBe(true);
    expect([win.shown, t.ww.current()]).toEqual([false, win]);
    expect(t.patches).toEqual([{ [A]: { open: true } }]);
    t.ww.raise(win);
    expect([win.shown, t.main.shown]).toEqual([true, false]);
  });

  it('đang ở khay mà cửa sổ chính được đưa lên → cửa sổ project đã đóng thì đóng hẳn, không nằm ẩn mãi', async () => {
    const t = setup();
    const win = await t.openA();
    t.main.close();
    win.close();
    t.ww.hideLast();
    expect(t.ww.navigate({ screen: 'settings' })).toBe(true);
    expect([t.main.shown, win.dead]).toEqual([true, true]);
    expect(t.patches.at(-1)).toEqual({ [A]: { open: false } });
  });

  it('lúc lifecycle quyết xong đã có cửa sổ khác hiện → chỉ ẩn cửa sổ vừa đóng, không cần khay', async () => {
    const t = setup();
    t.main.close();
    expect(t.state.lastClose).toBe(1);
    await t.openA();
    expect(t.ww.hideLast()).toBe(false);
    expect(t.main.shown).toBe(false);
  });

  it('đang thoát app → mọi cửa sổ đóng được, không ghi gì: lần sau mở lại', async () => {
    const t = setup();
    const win = await t.openA();
    t.state.quitting = true;
    win.close();
    t.main.close();
    expect([win.dead, t.main.dead, t.patches.length]).toEqual([true, true, 1]);
  });

  it('AC-16-24: gỡ project khi cửa sổ chính đang ẩn → cửa sổ chính hiện, cửa sổ project đóng, xoá mục đã lưu', async () => {
    const t = setup();
    const win = await t.openA();
    t.main.close();
    t.ww.onCommand('project.remove', { projectId: A });
    expect([t.main.shown, win.dead, t.state.lastClose]).toEqual([true, true, 0]);
    expect(t.patches.at(-1)).toEqual({ [A]: null });
    expect(t.ww.current()).toBe(t.main);
  });
});

describe('T-16-48 — đóng cửa sổ project còn bản nháp (F12 R25)', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('cửa sổ khác còn hiện → hỏi một lần; Ở lại → còn nguyên; Bỏ thay đổi → đóng hẳn, ghi đã đóng', async () => {
    const t = setup();
    const win = await t.openA();
    t.drafts.set(win, 1);
    win.close();
    win.close();
    await flush();
    expect([t.ask.mock.calls.length, win.dead, win.shown, t.patches.length]).toEqual([1, false, true, 1]);
    t.ask.mockResolvedValueOnce(true);
    win.close();
    await flush();
    expect([win.dead, t.patches.at(-1), t.state.lastClose]).toEqual([true, { [A]: { open: false } }, 0]);
  });

  it('cửa sổ chính chỉ ẩn, cửa sổ cuối cùng do lifecycle quyết → không hỏi ở đây', async () => {
    const t = setup();
    const win = await t.openA();
    t.drafts.set(t.main, 1).set(win, 1);
    t.main.close();
    win.close();
    await flush();
    expect([t.ask.mock.calls.length, t.main.dead, win.dead, t.state.lastClose]).toEqual([0, false, false, 1]);
  });

  it('cửa sổ khác đóng trong lúc hỏi → thành cửa sổ cuối cùng: lifecycle quyết, không tự đóng', async () => {
    const t = setup();
    const win = await t.openA();
    t.drafts.set(win, 1);
    let answer: (v: boolean) => void = () => undefined;
    t.ask.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    win.close();
    t.main.close();
    answer(true);
    await flush();
    expect([win.dead, t.state.lastClose]).toEqual([false, 1]);
    expect([t.ww.hideLast(), win.shown]).toEqual([true, false]);
  });

  it('đang ẩn ở khay mà cửa sổ khác lên trước → còn bản nháp thì vẫn ẩn, không bị huỷ; mở lại project thì hiện lại', async () => {
    const t = setup();
    const win = await t.openA();
    t.drafts.set(win, 1);
    t.main.close();
    win.close();
    t.ww.hideLast();
    t.ww.navigate({ screen: 'settings' });
    expect([win.dead, win.shown]).toEqual([false, false]);
    t.ww.openProject(A);
    expect([win.shown, t.ww.current(), t.made.length]).toEqual([true, win, 1]);
  });

  it('hộp gỡ project ở cửa sổ chính hỏi số bản nháp ở cửa sổ riêng: kể cả đang ẩn; không có cửa sổ hoặc id sai dạng → 0', async () => {
    const t = setup();
    expect(t.ww.draftsOf(A, MAIN)).toBe(0);
    const win = await t.openA();
    t.drafts.set(win, 2).set(t.main, 5);
    t.partial.set(t.main, { [A]: 3 });
    expect([A, B, '../x', undefined].map((id) => t.ww.draftsOf(id, MAIN))).toEqual([2, 0, 0, 0]);
    t.main.close();
    win.close();
    t.ww.hideLast();
    expect([win.shown, t.ww.draftsOf(A, MAIN)]).toEqual([false, 2]);
    win.destroy();
    expect(t.ww.draftsOf(A, MAIN)).toBe(0);
  });

  it('T-12-57: hộp gỡ ở cửa sổ riêng → chỉ tính phần của project đó ở cửa sổ chính, kể cả khi đang ẩn', async () => {
    const t = setup();
    const win = await t.openA();
    const own = 2;
    t.drafts.set(win, 4).set(t.main, 5);
    expect(t.ww.draftsOf(A, own)).toBe(0);
    t.partial.set(t.main, { [A]: 1, [B]: 2 });
    expect([t.ww.draftsOf(A, own), t.ww.draftsOf(B, own)]).toEqual([1, 2]);
    t.main.close();
    expect([t.main.shown, t.ww.draftsOf(A, own)]).toEqual([false, 1]);
  });
});

describe('T-16-40 — chọn cửa sổ đích (F16 R24, R26)', () => {
  it('AC-16-21: đích của project có cửa sổ riêng → cửa sổ đó; project khác hoặc không rõ → cửa sổ chính', async () => {
    const t = setup();
    const win = await t.openA();
    const own = { screen: 'sessions', location: S, projectId: A };
    const other = { screen: 'sessions', location: S, projectId: B };
    expect(t.ww.navigate(own)).toBe(true);
    expect([win.sent, t.main.sent, t.ww.current()]).toEqual([[own], [], win]);
    expect(t.ww.navigate(other)).toBe(true);
    expect([win.sent, t.main.sent, t.ww.current()]).toEqual([[own], [other], t.main]);
    expect(t.ww.navigate(undefined)).toBe(true);
    expect(t.main.sent).toEqual([other]);
    expect(t.ww.navigate({ screen: '../x' })).toBe(false);
  });

  it('AC-16-25: Settings luôn ở cửa sổ chính, kể cả khi nó đang ẩn', async () => {
    const t = setup();
    const win = await t.openA();
    t.main.close();
    expect(t.ww.navigate({ screen: 'settings', projectId: A })).toBe(true);
    expect([t.main.shown, t.main.sent, win.sent, win.dead]).toEqual([true, [{ screen: 'settings', projectId: A }], [], false]);
  });
});

describe('T-16-40 — báo cửa sổ khác (F16 R25)', () => {
  it('AC-16-23: chỉ lệnh đổi dữ liệu dùng chung mới báo; bố cục của riêng cửa sổ thì không', () => {
    expect(changedBy('settings.update', { general: { language: 'ja' } })).toBe('settings');
    expect(changedBy('settings.update', { ui: { lastScreen: 'audit' } })).toBeNull();
    expect(changedBy('project.register', {})).toBe('projects');
    expect(changedBy('projects.list', {})).toBeNull();
    expect(changedBy('toString', {})).toBeNull();
  });

  it('bridge: chỉ báo khi lệnh thành công, kèm cửa sổ gửi; openProject chỉ nhận từ aidev://app', async () => {
    const on = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
    const onCommand = vi.fn();
    const openProject = vi.fn(() => true);
    const call = vi.fn(async (name: string) => {
      if (name === 'project.trust') throw new Error('hỏng');
      return { ok: true };
    });
    installBridge({
      ipcMain: { handle: (ch: string, h: never) => void on.set(ch, h), on: (ch: string, h: never) => void on.set(ch, h) } as never,
      engine: { call, subscribe: () => () => undefined, state: () => 'ready' as const } as never,
      pickFolder: async () => null,
      audit: { state: vi.fn(), rotateKey: vi.fn(), resetKey: vi.fn() },
      openSession: () => true, openProject, projectDrafts: () => 0, focusMain: () => true, onCommand,
      shell: { openExternal: vi.fn(), openSessionFolder: vi.fn(), openLicenses: vi.fn() },
      connection: readyConnection, broadcast: () => undefined,
      log: vi.fn(),
    });
    const from = (url: string) => ({ sender: { id: 7 }, senderFrame: { url } });
    const app = from('aidev://app/index.html');
    await on.get(IPC.call)?.(app, 'project.remove', { projectId: A });
    await on.get(IPC.call)?.(app, 'project.trust', { projectId: A });
    expect(onCommand.mock.calls).toEqual([['project.remove', { projectId: A }, 7]]);
    on.get(IPC.openProject)?.(from('https://evil.example/'), A);
    expect(openProject).not.toHaveBeenCalled();
    on.get(IPC.openProject)?.(app, A);
    expect(openProject).toHaveBeenCalledWith(A);
  });
});
