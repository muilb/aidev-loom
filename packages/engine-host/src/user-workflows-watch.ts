// Theo dõi `<AIDEV_HOME>/workflows/` và báo qua topic `workflows` (F05 R10, AC-05-13; plan F05 §12.5; T-05-23). `fs.watch` chỉ là tín hiệu
// "có thể đã đổi": chờ 200 ms, đọc lại, so mã băm, nội dung khác mới phát. Tin bị bỏ sót được bù khi có người đăng ký topic và khi danh mục
// được hỏi (`poke`). Chỉ chạy khi có người đăng ký. Không tạo thư mục.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stepTextFiles, WorkflowIdSchema, type WorkflowsTopicEvent } from '@aidev/contracts';
import { checkWorkflow } from '@aidev/service-workflow-catalog';
import { parseWorkflowText } from '@aidev/service-workflow-library';
import { type PushTimers, REAL_TIMERS } from './push.ts';
import type { RouterHost } from './router.ts';
import { readUserWorkflowTexts, type UserWorkflows, userWorkflows } from './user-workflows.ts';
import { WORKFLOWS_DIR } from './workflows.ts';

/** Từ tin đầu tiên tới lúc đọc lại; tin tới trong lúc chờ dồn chung, không lùi hạn. */
export const WATCH_DELAY_MS = 200;
/** `fs.watch` hỏng: thử mở lại, kèm đọc lại, sau chừng này. */
export const WATCH_RETRY_MS = 5000;
/** Số file duyệt trong `prompts/`; file prompt được workflow nhắc tới thì luôn đọc. */
const MAX_PROMPT_FILES = 500;
/** Trần của `ids` trong contract. */
const MAX_IDS = 500;

/** Mở theo dõi một thư mục; ném khi không mở được. Trả hàm đóng. */
export type WatchDir = (dir: string, recursive: boolean, onEvent: (type: string, name: string | null) => void, onError: (err: unknown) => void) => () => void;

const fsWatch: WatchDir = (dir, recursive, onEvent, onError) => {
  const w = fs.watch(dir, { recursive, persistent: false }, onEvent);
  w.on('error', onError);
  return () => w.close();
};

/** Một file của thư mục. `ids`: workflow bị ảnh hưởng khi file đổi, rỗng = không rõ. `refs`: các `prompt_file`, `criteria_file` của workflow. */
interface Entry { hash: string; ids: readonly string[]; refs: readonly string[] }
type Snapshot = ReadonlyMap<string, Entry>;

const sha = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
/** Windows và macOS không phân biệt hoa thường: `Prompts\A.md` trong workflow là file `prompts/a.md` trên đĩa. */
const promptKey = (file: string): string => {
  const slashed = file.replaceAll('\\', '/');
  return `prompt:${process.platform === 'linux' ? slashed : slashed.toLowerCase()}`;
};

function describeWorkflow(file: string, text: string): Pick<Entry, 'ids' | 'refs'> {
  const parsed = parseWorkflowText(file, text);
  if (!('data' in parsed)) return { ids: [], refs: [] };
  const id = WorkflowIdSchema.safeParse((parsed.data as { id?: unknown } | null)?.id);
  const checked = checkWorkflow(parsed.data, 'user');
  const refs = 'workflow' in checked ? stepTextFiles(checked.workflow).map((f) => f.path) : [];
  return { ids: id.success ? [id.data] : [], refs: [...new Set(refs)] };
}

/** File thường dưới `prompts/`, đường dẫn so với `root`. Không đi theo liên kết. */
function promptNames(root: string): string[] {
  const out: string[] = [];
  const dirs = ['prompts'];
  for (let dir = dirs.pop(); dir !== undefined && out.length < MAX_PROMPT_FILES; dir = dirs.pop()) {
    try {
      for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        if (e.isDirectory()) dirs.push(`${dir}/${e.name}`);
        else if (e.isFile()) out.push(`${dir}/${e.name}`);
      }
    } catch {
      // Chưa có, hoặc vừa bị xoá: coi như không có file.
    }
  }
  return out.slice(0, MAX_PROMPT_FILES);
}

function takeSnapshot(dir: string, files: UserWorkflows, last: Snapshot | undefined): Snapshot {
  const out = new Map<string, Entry>();
  const users = new Map<string, { file: string; ids: string[] }>(promptNames(dir).map((file) => [promptKey(file), { file, ids: [] }]));
  for (const f of readUserWorkflowTexts(dir)) {
    const hash = sha('text' in f ? f.text : f.reason);
    const old = last?.get(f.file);
    const entry = old?.hash === hash ? old : { hash, ...('text' in f ? describeWorkflow(f.file, f.text) : { ids: [], refs: [] }) };
    out.set(f.file, entry);
    for (const file of entry.refs) {
      const key = promptKey(file);
      const user = users.get(key) ?? { file, ids: [] };
      user.ids.push(...entry.ids);
      users.set(key, user);
    }
  }
  for (const [key, { file, ids }] of users) {
    const blob = files.promptBlob(file);
    out.set(key, { hash: 'data' in blob ? sha(blob.data) : blob.problem, ids, refs: [] });
  }
  return out;
}

/** Workflow của những file khác nhau giữa hai lần đọc; null = không có gì đổi, rỗng = có đổi nhưng có file không rõ của workflow nào. */
function changedIds(before: Snapshot, after: Snapshot): string[] | null {
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k)?.hash !== after.get(k)?.hash);
  if (changed.length === 0) return null;
  const each = changed.map((k) => [...(before.get(k)?.ids ?? []), ...(after.get(k)?.ids ?? [])]);
  const ids = [...new Set(each.flat())].sort();
  return each.some((e) => e.length === 0) || ids.length > MAX_IDS ? [] : ids;
}

export interface WorkflowWatchDeps {
  home: string;
  files: UserWorkflows;
  publish(event: WorkflowsTopicEvent): void;
  onError(err: unknown): void;
  watch?: WatchDir;
  timers?: Pick<PushTimers, 'setTimeout' | 'clearTimeout'>;
}

export interface WorkflowWatch {
  /** Có người đăng ký: mở lại theo dõi và đọc lại ngay. Khác lần đọc trước (kể cả lần trước khi tạm dừng) → phát. */
  start(): void;
  /** Danh mục vừa được hỏi: hẹn đọc lại, phòng khi hệ điều hành bỏ sót tin. Không ai đăng ký → không làm gì. */
  poke(): void;
  /** Không còn ai đăng ký: đóng theo dõi và hẹn giờ, giữ mã băm để so ở lần `start` sau. */
  stop(): void;
}

interface WatcherSet {
  home: string;
  watch: WatchDir;
  /** Nhận hàm đóng của từng watcher. */
  closers: (() => void)[];
  /** Bộ này còn dùng; tin tới sau khi đã đóng thì bỏ. */
  current(): boolean;
  /** `recreated`: `workflows` vừa được tạo, xoá hay đổi tên, phải mở lại theo dõi. */
  changed(recreated: boolean): void;
  failed(err: unknown): void;
}

/**
 * Theo dõi cả thư mục cha (không đệ quy, chỉ nghe tên `workflows`): biết lúc thư mục được tạo, xoá, đổi tên mà không phải hỏi định kỳ.
 * Mở thư mục cha trước, để thư mục tạo giữa chừng vẫn có tin.
 */
function openWatchers({ home, watch, closers, current, changed, failed }: WatcherSet): void {
  const dir = path.join(home, WORKFLOWS_DIR);
  const add = (target: string, onEvent: (type: string, name: string | null) => void) => {
    // Xoá `workflows` thì Windows báo lỗi trên chính thư mục đó; không phải hỏng, thư mục cha báo khi có lại.
    const broken = (err: unknown) => (target === dir && !fs.existsSync(dir) ? changed(true) : failed(err));
    try {
      closers.push(watch(target, target === dir, (type, name) => {
        if (current()) onEvent(type, name);
      }, (err) => {
        if (current()) broken(err);
      }));
    } catch (err) {
      broken(err);
    }
  };
  add(home, (type, name) => {
    if (name === null || name.toLowerCase() === WORKFLOWS_DIR) changed(type === 'rename' || name === null);
  });
  if (fs.existsSync(dir)) add(dir, () => changed(false));
}

export function watchUserWorkflows({ home, files, publish, onError, watch = fsWatch, timers = REAL_TIMERS }: WorkflowWatchDeps): WorkflowWatch {
  let active = false;
  let reopen = false;
  let snapshot: Snapshot | undefined;
  let delay: unknown = null;
  let retry: unknown = null;
  let closers: (() => void)[] = [];
  /** Mã lỗi đã ghi log, để lần thử lại không ghi lặp. */
  let reported: string | undefined;

  function closeAll(): void {
    if (retry !== null) timers.clearTimeout(retry);
    retry = null;
    for (const close of closers.splice(0)) close();
  }

  function check(): void {
    try {
      if (reopen) open();
      const next = takeSnapshot(path.join(home, WORKFLOWS_DIR), files, snapshot);
      const ids = snapshot ? changedIds(snapshot, next) : null;
      snapshot = next;
      if (ids) publish({ type: 'workflows_changed', ids });
    } catch (err) {
      onError(err);
    }
  }

  function schedule(): void {
    if (!active || delay !== null) return;
    delay = timers.setTimeout(() => {
      delay = null;
      check();
    }, WATCH_DELAY_MS);
  }

  /** Theo dõi hỏng: đọc lại sớm, còn mở lại thì chờ lâu hơn để lỗi lặp không thành vòng quay. */
  function failed(err: unknown): void {
    const code = String((err as NodeJS.ErrnoException | undefined)?.code ?? 'không rõ mã');
    if (code !== reported) onError(new Error(`engine-host: không theo dõi được thư mục ${WORKFLOWS_DIR} (${code})`));
    reported = code;
    schedule();
    retry ??= timers.setTimeout(() => {
      retry = null;
      reopen = true;
      check();
    }, WATCH_RETRY_MS);
  }

  function open(): void {
    reopen = false;
    closeAll();
    const mine: (() => void)[] = [];
    closers = mine;
    openWatchers({
      home, watch, closers: mine,
      current: () => active && closers === mine,
      changed(recreated) {
        reopen ||= recreated;
        schedule();
      },
      failed,
    });
  }

  return {
    start() {
      active = true;
      reopen = true;
      check();
    },
    poke: schedule,
    stop() {
      active = false;
      if (delay !== null) timers.clearTimeout(delay);
      delay = null;
      closeAll();
    },
  };
}

/** `userWorkflows` kèm theo dõi theo topic `workflows` của `host`; `stopWatch` khi tắt engine. */
export function watchedUserWorkflows(home: string, host: RouterHost, onError: (err: unknown) => void): { files: UserWorkflows; stopWatch(): void } {
  const files = userWorkflows(home);
  const watch = watchUserWorkflows({ home, files, onError, publish: (event) => host.router.publish('workflows', [event]) });
  const off = host.onTopic('workflows', { subscribed: watch.start, empty: watch.stop });
  return {
    files: { ...files, read: () => (watch.poke(), files.read()) },
    stopWatch() {
      off();
      watch.stop();
    },
  };
}
