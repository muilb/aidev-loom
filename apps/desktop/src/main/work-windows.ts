// Cửa sổ làm việc (F16 §4.9, T-16-40): cửa sổ chính và mỗi project tối đa một cửa sổ. Quyết định mở, đóng, đưa lên trước,
// chọn cửa sổ đích; không import electron (work-window-setup.ts nối với BrowserWindow, khay và lifecycle).
// "Hiện" tính theo việc app đã ẩn hay chưa, không hỏi `isVisible()`: cửa sổ thu nhỏ hoặc vừa tạo, chưa vẽ xong, vẫn là đang mở.
// Đang mở cửa sổ nào nằm ở `settings.ui.projectWindows` (R25); vị trí trong từng cửa sổ do renderer lưu.
import { type EngineApi, IdSchema, type SettingsPatch } from '@aidev/contracts';
import { type MainWindowLike, type NavigateTarget, focusMainWindow, parseNavigateTarget } from './focus-main.ts';
import { APP_ENTRY_URL } from './renderer-protocol.ts';

export const MAIN_WINDOW_TITLE = 'aidev';

/** Trang của cửa sổ project (R23): cùng renderer, chế độ qua query như cửa sổ phụ của session. */
export function projectWindowUrl(projectId: string): string {
  const u = new URL(APP_ENTRY_URL);
  u.searchParams.set('window', 'project');
  u.searchParams.set('projectId', projectId);
  return u.toString();
}

export const projectWindowTitle = (name: string): string => `${name} — ${MAIN_WINDOW_TITLE}`;

/** Dữ liệu dùng chung vừa đổi ở một cửa sổ (R25): cửa sổ khác đọc lại. */
export type ChangedKind = 'settings' | 'projects';

const CHANGED_BY = new Map<string, ChangedKind>([
  ['role.save', 'settings'],
  ['role.remove', 'settings'],
  ['project.register', 'projects'],
  ['project.update', 'projects'],
  ['project.remove', 'projects'],
  ['project.trust', 'projects'],
  ['project.fetch', 'projects'],
  ['workflow.trust', 'projects'],
]);

/** Command (đã thành công) làm đổi dữ liệu dùng chung nào; `null` = không. Bố cục (`ui`) là của riêng từng cửa sổ. */
export function changedBy(name: string, input: unknown): ChangedKind | null {
  if (name === 'settings.update') return Object.keys(input ?? {}).some((k) => k !== 'ui') ? 'settings' : null;
  return CHANGED_BY.get(name) ?? null;
}

/** Phần BrowserWindow mà module này cần. */
export interface WorkWindow extends MainWindowLike {
  hide(): void;
  destroy(): void;
  setTitle(title: string): void;
  on(event: 'close', cb: (e: { preventDefault(): void }) => void): unknown;
  on(event: 'focus' | 'closed', cb: () => void): unknown;
}

export interface WorkWindowsDeps<W extends WorkWindow> {
  engine: Pick<EngineApi, 'call'>;
  create(url: string, title: string): W;
  /** Đang thoát app: cho mọi cửa sổ đóng. */
  quitting(): boolean;
  /** Đóng cửa sổ làm việc cuối cùng (R17, R27): `true` = để đóng, `false` = lifecycle tự quyết (khay, hỏi, thoát). */
  onLastClose(): boolean;
  /** Một cửa sổ làm việc vừa được đưa lên: bỏ khay. */
  onRaised(): void;
  /** Số bản nháp chưa lưu của cửa sổ (F12 R25). */
  drafts(win: W): number;
  /** Phần của một project trong số đó. */
  projectDrafts(win: W, projectId: string): number;
  /** Id webContents, để biết cửa sổ nào đang hỏi. */
  idOf(win: W): number;
  /** Hỏi trước khi đóng hẳn cửa sổ còn bản nháp; `true` = bỏ bản nháp. */
  confirmDiscard(win: W): Promise<boolean>;
  navigateChannel: string;
  onError(err: unknown): void;
}

export interface WorkWindows<W extends WorkWindow> {
  attachMain(win: W): void;
  /** Mở hoặc đưa lên cửa sổ của project (R23); `false` = id sai dạng. Project không tồn tại → bỏ qua. */
  openProject(projectId: unknown): boolean;
  /**
   * Số bản nháp mất khi gỡ project (F12 R25), không tính cửa sổ đang hỏi: mọi bản nháp ở cửa sổ riêng của project (nó đóng theo),
   * phần của project ở cửa sổ khác. Tính cả cửa sổ đang ẩn; id sai dạng → 0.
   */
  draftsOf(projectId: unknown, askerId: number): number;
  /** Lúc khởi động: mở lại các cửa sổ project đang mở khi thoát (R25). */
  restore(): Promise<void>;
  /** Đưa đúng cửa sổ lên rồi điều hướng (R26); `false` = target sai dạng. */
  navigate(target: unknown): boolean;
  raise(win: W): void;
  /** Cửa sổ dùng gần nhất; mọi cửa sổ đang ẩn (khay) → cửa sổ đóng sau cùng. */
  current(): W | null;
  all(): W[];
  /** Ẩn cửa sổ vừa bấm đóng để thu xuống khay; `false` = lúc này đã có cửa sổ khác hiện, không cần khay. */
  hideLast(): boolean;
  /** Command qua bridge đã thành công: gỡ / đổi tên project (R23, R28). */
  onCommand(name: string, input: unknown): void;
}

type WindowPatch = NonNullable<NonNullable<SettingsPatch['ui']>['projectWindows']>[string];

class WorkWindowsImpl<W extends WorkWindow> {
  private main: W | null = null;
  private readonly projects = new Map<string, W>();
  private readonly opening = new Set<string>();
  private readonly hidden = new Set<W>();
  /** Dùng gần nhất trước. */
  private recent: W[] = [];
  private closing: W | null = null;
  /** Đang hiện hộp hỏi về bản nháp. */
  private readonly asking = new Set<W>();
  private readonly deps: WorkWindowsDeps<W>;

  constructor(deps: WorkWindowsDeps<W>) {
    this.deps = deps;
  }

  all(): W[] {
    return [...(this.main ? [this.main] : []), ...this.projects.values()].filter((w) => !w.isDestroyed());
  }

  current(): W | null {
    const alive = this.recent.filter((w) => !w.isDestroyed());
    return alive.find((w) => !this.hidden.has(w)) ?? alive[0] ?? null;
  }

  private shown(except?: W): W[] {
    return this.all().filter((w) => w !== except && !this.hidden.has(w));
  }

  private touch(win: W): void {
    this.recent = [win, ...this.recent.filter((w) => w !== win)];
  }

  private save(projectId: string, patch: WindowPatch): void {
    void this.deps.engine.call('settings.update', { ui: { projectWindows: { [projectId]: patch } } }).catch(this.deps.onError);
  }

  private async names(): Promise<Map<string, string>> {
    const { items } = await this.deps.engine.call('projects.list', {});
    return new Map(items.map(({ project }) => [project.id, project.name]));
  }

  private forget(win: W): void {
    for (const [id, w] of this.projects) if (w === win) this.projects.delete(id);
    if (this.main === win) this.main = null;
    this.hidden.delete(win);
    this.recent = this.recent.filter((w) => w !== win);
  }

  /** `closeOne`: đóng khi còn cửa sổ khác hiện; trả `true` = để Electron đóng thật. */
  private track(win: W, closeOne: () => boolean): void {
    this.touch(win);
    win.on('focus', () => this.touch(win));
    win.on('closed', () => this.forget(win));
    win.on('close', (e) => {
      if (this.deps.quitting()) return;
      if (this.shown(win).length > 0) {
        if (!closeOne()) e.preventDefault();
        return;
      }
      this.closing = win;
      if (!this.deps.onLastClose()) e.preventDefault();
    });
  }

  attachMain(win: W): void {
    this.main = win;
    this.track(win, () => {
      this.hidden.add(win);
      win.hide();
      return false;
    });
  }

  private create(id: string, name: string): void {
    const win = this.deps.create(projectWindowUrl(id), projectWindowTitle(name));
    this.projects.set(id, win);
    this.track(win, () => {
      if (this.deps.drafts(win) > 0) return void this.askThenClose(id, win).catch(this.deps.onError), false;
      this.release(id, win);
      return true;
    });
  }

  private release(id: string, win: W): void {
    this.save(id, { open: false });
    // Bỏ khỏi danh sách ngay, không đợi `closed`: hai cửa sổ đóng sát nhau thì cửa sổ sau mới biết mình là cuối cùng.
    this.forget(win);
  }

  private async askThenClose(id: string, win: W): Promise<void> {
    if (this.asking.has(win)) return;
    this.asking.add(win);
    const discard = await this.deps.confirmDiscard(win).finally(() => this.asking.delete(win));
    if (!discard || win.isDestroyed() || this.deps.quitting()) return;
    if (this.shown(win).length === 0) {
      // Cửa sổ khác đã đóng trong lúc hỏi: đây là cửa sổ cuối cùng, lifecycle quyết (khay hoặc thoát).
      this.closing = win;
      this.deps.onLastClose();
      return;
    }
    this.release(id, win);
    win.destroy();
  }

  private async open(id: string): Promise<void> {
    if (this.opening.has(id)) return;
    this.opening.add(id);
    try {
      const name = (await this.names()).get(id);
      if (name === undefined || this.deps.quitting()) return;
      this.create(id, name);
      this.save(id, { open: true });
      this.deps.onRaised();
    } finally {
      this.opening.delete(id);
    }
  }

  openProject(raw: unknown): boolean {
    const id = IdSchema.safeParse(raw);
    if (!id.success) return false;
    const existing = this.projects.get(id.data);
    if (existing && !existing.isDestroyed()) this.raise(existing);
    else void this.open(id.data).catch(this.deps.onError);
    return true;
  }

  draftsOf(raw: unknown, askerId: number): number {
    const id = IdSchema.safeParse(raw);
    if (!id.success) return 0;
    const own = this.projects.get(id.data);
    return this.all()
      .filter((w) => this.deps.idOf(w) !== askerId)
      .reduce((sum, w) => sum + (w === own ? this.deps.drafts(w) : this.deps.projectDrafts(w, id.data)), 0);
  }

  async restore(): Promise<void> {
    const saved = (await this.deps.engine.call('settings.get', {})).ui.projectWindows ?? {};
    const open = Object.entries(saved).flatMap(([id, w]) => (w?.open ? [id] : []));
    if (open.length === 0) return;
    const byId = await this.names();
    for (const id of open) {
      const name = byId.get(id);
      if (name === undefined) this.save(id, null);
      else if (!this.deps.quitting() && !this.projects.has(id) && !this.opening.has(id)) this.create(id, name);
    }
  }

  raise(win: W): void {
    if (focusMainWindow(win, undefined, this.deps.navigateChannel)) this.raised(win);
  }

  /**
   * Vừa lên trước: cửa sổ project còn ẩn từ lúc ở khay là cửa sổ người dùng đã đóng → đóng hẳn, giữ vị trí. Còn bản nháp thì
   * để ẩn (F12 R25: chỉ ẩn đi thì không mất, không hỏi); mở lại project hay thoát app sẽ gặp lại nó.
   */
  private raised(win: W): void {
    this.hidden.delete(win);
    this.touch(win);
    for (const [id, w] of [...this.projects]) {
      if (!this.hidden.has(w) || this.deps.drafts(w) > 0) continue;
      this.release(id, w);
      w.destroy();
    }
    this.deps.onRaised();
  }

  private route(target: NavigateTarget | undefined): W | null {
    const own = target?.projectId !== undefined && target.screen !== 'settings' ? this.projects.get(target.projectId) : undefined;
    return own ?? this.main;
  }

  navigate(raw: unknown): boolean {
    const target = parseNavigateTarget(raw);
    const win = target === null ? null : this.route(target);
    if (!win || !focusMainWindow(win, raw, this.deps.navigateChannel)) return false;
    this.raised(win);
    return true;
  }

  hideLast(): boolean {
    const win = this.closing;
    this.closing = null;
    if (win && !win.isDestroyed()) {
      this.hidden.add(win);
      this.touch(win);
      win.hide();
    }
    return this.shown().length === 0;
  }

  onCommand(name: string, input: unknown): void {
    if (name === 'project.update') return void this.retitle().catch(this.deps.onError);
    const id = IdSchema.safeParse((input as { projectId?: unknown } | null)?.projectId);
    if (name === 'project.remove' && id.success) this.removeProject(id.data);
  }

  private removeProject(id: string): void {
    const win = this.projects.get(id);
    if (win) {
      const last = this.shown(win).length === 0;
      this.forget(win);
      if (last && this.main) this.raise(this.main);
      win.destroy();
    }
    this.save(id, null);
  }

  private async retitle(): Promise<void> {
    if (this.projects.size === 0) return;
    const byId = await this.names();
    for (const [id, w] of this.projects) {
      const name = byId.get(id);
      if (name !== undefined && !w.isDestroyed()) w.setTitle(projectWindowTitle(name));
    }
  }
}

export function createWorkWindows<W extends WorkWindow>(deps: WorkWindowsDeps<W>): WorkWindows<W> {
  return new WorkWindowsImpl(deps);
}
