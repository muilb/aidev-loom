// Plugin snapshot của session (F06 R2b, ADR-004; T-06-26): khe `plugin` của snapshot lõi. Lúc tạo session đọc `.claude/commands`
// ở commit cấu hình, `.claude/skills` và `CLAUDE.md` ở branch base (adapter-git, không đọc working tree), `service-config` làm sạch và băm, rồi ghi ra
// `<AIDEV_HOME>/plugins/<hash>/`: `plugin/` là thư mục đưa cho provider, `CLAUDE.md` (đã làm sạch) nằm ngoài nó. Claude Code coi mọi file
// trong `commands/` là skill, nên mỗi lệnh có gọi một thư mục (chỉ file lệnh đó và `skills/`), lượt không gọi lệnh dùng thư mục không có `commands/`.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { type GitClient, RepoObjectError, configCommitOf, readLinkedFileAt, readTreeFiles } from '@aidev/adapter-git';
import { agentSteps, ApiFailure, type SlashCall, apiError, workflowSlashCalls } from '@aidev/contracts';
import { assertWorkflowCommands, commandName, type PromptTextOf, type TeamFile, workflowNeedsPlugin, type WorkflowPlugin, workflowTeamFiles } from '@aidev/service-workflow-catalog';
import { type SessionPlugin, type SnapshotScope, type SnapshotSlot, type SnapshotSources, sensitiveName, type WorkflowEntry } from '@aidev/kernel';
import {
  type PluginChange, type PluginEntry, type PluginSnapshot, type TeamProjectRef, configRef, createPluginSnapshot, pluginHash,
} from '@aidev/service-config';

export const PLUGINS_DIR = 'plugins';
/** Tên plugin của repo: lệnh gọi bằng `/repo:<lệnh>` (ADR-004 §5). */
export const PLUGIN_NAME = 'repo';
/** Trần của cây nguồn; vượt → báo lỗi, không cắt bớt. `.md` có trần riêng vì đi qua bộ làm sạch. */
export const PLUGIN_LIMITS = { maxFiles: 1000, maxBytes: 16 * 1024 * 1024, maxMarkdownBytes: 256 * 1024 } as const;
/** Số thay đổi ghi trong snapshot; `changeCount` luôn là tổng thật. */
const CHANGES_MAX = 500;
const MANIFEST = JSON.stringify({ name: PLUGIN_NAME, version: '0.0.0', description: 'Commands and skills of the project repository' });

/** Giá trị khe `plugin` (`Snapshot.slots.plugin`). `hash`: thư mục không có lệnh; `commands`: lệnh có gọi → thư mục của nó. `error` = session không có plugin; lý do chi tiết ở log. */
export type PluginSlot =
  | { hash: string; commands?: [name: string, hash: string][]; configSha: string; files: number; changeCount: number; changes: PluginChange[] }
  | { configSha: string | null; error: 'too_large' | 'failed' };

const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i;
/**
 * Đoạn đường dẫn mà Windows không giữ nguyên hoặc hiểu khác: rỗng / `.` / `..`, ký tự cấm (`\`, `:` của ổ đĩa và luồng ADS…),
 * dấu chấm / cách ở cuối (`SKILL.md.` mở ra `SKILL.md`), tên thiết bị, dạng tên ngắn 8.3 (`SKILL~1.MD`).
 */
const badSegment = (s: string): boolean =>
  // eslint-disable-next-line no-control-regex -- chặn ký tự điều khiển trong tên file
  s === '' || /[\u0000-\u001f<>:"|?*\\\ufffd]|[. ]$|~\d/.test(s) || DEVICE.test(s);

/** Bỏ mục có tên không an toàn, tên nhạy cảm (`.env`, `*.pem`…: agent được đọc và Grep trong thư mục plugin) và mục trùng với mục trước khi không phân biệt hoa thường (cả thư mục), ghi vào `changes`. */
function safeEntries(entries: readonly PluginEntry[], changes: PluginChange[]): PluginEntry[] {
  const seen = new Map<string, string>();
  return entries.filter(({ path: p }) => {
    const seg = p.split('/');
    // Thư mục mang `/` ở cuối: khác hoa thường, hay file trùng tên thư mục, đều là hai giá trị khác nhau của cùng một khoá.
    const own = seg.map((_, i) => seg.slice(0, i + 1).join('/') + (i < seg.length - 1 ? '/' : ''));
    const key = (s: string) => s.replace(/\/$/, '').toLowerCase();
    const clash = own.some((s) => seen.has(key(s)) && (seen.get(key(s)) !== s || !s.endsWith('/')));
    const detail = seg.some(badSegment) ? 'tên không an toàn' : seg.some((s) => sensitiveName(s) !== null) ? 'tên nhạy cảm' : clash ? 'trùng tên khi không phân biệt hoa thường' : null;
    if (detail === null) for (const s of own) seen.set(key(s), s);
    else changes.push({ file: p, line: 0, kind: 'file_dropped', detail });
    return detail === null;
  });
}

export interface PluginDir {
  /** Thư mục đã làm sạch cho `AgentRunInput.plugin.path`. */
  path: string;
  /** CLAUDE.md đã làm sạch; null = repo không có. */
  projectInstructions: string | null;
}

export interface PluginStore {
  /** Ghi bản đã làm sạch, hoặc dùng lại thư mục đã có đúng nội dung. */
  put(s: Pick<PluginSnapshot, 'hash' | 'files' | 'projectInstructions'>): Promise<PluginDir>;
  /** Thư mục của `hash`, đọc lại và băm lại toàn bộ; thiếu, thừa hay khác một byte → null. */
  open(hash: string): Promise<PluginDir | null>;
}

/** File dưới `dir`; gặp thứ không phải file / thư mục thường (symlink, junction) → ném. */
async function filesUnder(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix + e.name;
    if (e.isDirectory()) out.push(...(await filesUnder(dir, `${rel}/`)));
    else if (e.isFile()) out.push(rel);
    else throw new Error(`plugin snapshot: ${rel} không phải file thường`);
  }
  return out;
}

export function createPluginStore(home: string): PluginStore {
  const root = path.join(home, PLUGINS_DIR);
  const open = async (hash: string): Promise<PluginDir | null> => {
    if (!/^[0-9a-f]{64}$/.test(hash)) return null;
    const dir = path.join(root, hash);
    try {
      let projectInstructions: string | null = null;
      let manifest = '';
      const files: PluginEntry[] = [];
      for (const rel of (await filesUnder(dir)).sort()) {
        const data = await fs.readFile(path.join(dir, rel));
        if (rel === 'CLAUDE.md') projectInstructions = data.toString('utf8');
        else if (rel === 'plugin/.claude-plugin/plugin.json') manifest = data.toString('utf8');
        else files.push({ path: rel.startsWith('plugin/') ? rel.slice(7) : `../${rel}`, data });
      }
      if (manifest !== MANIFEST || pluginHash(files, projectInstructions) !== hash) return null;
      return { path: path.join(dir, 'plugin'), projectInstructions };
    } catch {
      return null;
    }
  };
  const write = async (s: Parameters<PluginStore['put']>[0]): Promise<PluginDir> => {
    const have = await open(s.hash);
    if (have) return have;
    // Ghi đủ vào thư mục tạm rồi đổi tên: không ai thấy bản đang ghi dở dưới tên `<hash>`.
    const tmp = path.join(root, `.tmp-${randomUUID()}`);
    const put = async (rel: string, data: string | Uint8Array): Promise<void> => {
      const file = path.resolve(tmp, rel);
      if (!file.startsWith(tmp + path.sep)) throw new Error(`plugin snapshot: ${rel} ra ngoài thư mục đích`);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, data, { flag: 'wx' }); // đã có → lỗi, không ghi đè
    };
    try {
      await put('plugin/.claude-plugin/plugin.json', MANIFEST);
      for (const f of s.files) await put(`plugin/${f.path}`, f.data);
      if (s.projectInstructions !== null) await put('CLAUDE.md', s.projectInstructions);
      const dir = path.join(root, s.hash);
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }); // bản cũ hỏng (`open` vừa từ chối)
      for (let left = 5; ; left--) {
        const err = await fs.rename(tmp, dir).then(() => null, (e: unknown) => e as Error);
        if (!err) break;
        if (left === 0) throw err;
        await new Promise((r) => setTimeout(r, 100)); // Windows: trình diệt virus còn giữ file vừa ghi
      }
    } finally {
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
    const done = await open(s.hash);
    if (!done) throw new Error(`plugin snapshot: bản vừa ghi ${s.hash} không đúng nội dung`);
    return done;
  };
  // Lần lượt trong engine: hai session cùng nội dung không xoá / ghi chồng thư mục của nhau.
  let last: Promise<unknown> = Promise.resolve();
  return { open, put: (s) => (last = last.then(() => write(s), () => write(s))) as Promise<PluginDir> };
}

/**
 * Lệnh gọi được và file của nó, đặt tên như Claude Code (2.1.337): `commands/a/b.md` → `a:b`; thư mục trong `commands/` có `SKILL.md`
 * là một lệnh mang tên thư mục. Một tên có thể có nhiều dòng.
 */
export function commandFiles(files: readonly string[]): [name: string, file: string][] {
  const isSkill = (f: string): boolean => /\/skill\.md$/i.test(f);
  const cmds = files.filter((f) => f.startsWith('commands/') && f.endsWith('.md')).map((f) => f.slice('commands'.length));
  const skillDirs = new Set(cmds.filter(isSkill).map((f) => path.posix.dirname(f)));
  const names = cmds.flatMap((f): [string, string][] => {
    const dir = path.posix.dirname(f);
    if (skillDirs.has(dir)) return isSkill(f) && dir !== '/' ? [[dir, f]] : [];
    return [...skillDirs].some((d) => f.startsWith(`${d}/`)) ? [] : [[f.slice(0, -'.md'.length), f]];
  });
  return names.map(([n, f]) => [n.slice(1).replaceAll('/', ':'), `commands${f}`]);
}

/** Lệnh và skill gọi được; skill là thư mục con trực tiếp của `skills/` có `SKILL.md`. */
export function pluginEntries(files: readonly string[]): Pick<SessionPlugin, 'commands' | 'skills'> {
  const skills = files.flatMap((f) => /^skills\/([^/]+)\/skill\.md$/i.exec(f)?.[1] ?? []);
  return { commands: commandFiles(files).map(([n]) => n).sort(), skills: skills.sort() };
}

/** Phần của snapshot cho lượt gọi lệnh `name`: đúng file của lệnh đó và `skills/`; vắng → không file lệnh nào. */
export function turnSnapshot(s: PluginSnapshot, name?: string): Pick<PluginSnapshot, 'hash' | 'files' | 'projectInstructions'> {
  const own = commandFiles(s.files.map((f) => f.path)).find(([n]) => n === name)?.[1];
  const files = s.files.filter((f) => f.path === own || f.path.startsWith('skills/'));
  return { files, projectInstructions: s.projectInstructions, hash: pluginHash(files, s.projectInstructions) };
}

/** Port `KernelRuntime.openPlugin` (T-06-27): mở thư mục của lượt theo khe của session, băm lại trước khi trả; lệnh lạ → thư mục không có lệnh. */
export function sessionPluginOpener(store: Pick<PluginStore, 'open'>): (slot: unknown, command?: string) => Promise<SessionPlugin | null> {
  return async (slot, command) => {
    const { hash, commands = [] } = (slot ?? {}) as Partial<Extract<PluginSlot, { hash: string }>>;
    const own = command === undefined ? undefined : commands.find(([n]) => n === commandName(command, PLUGIN_NAME));
    const at = own?.[1] ?? hash;
    const dir = typeof at === 'string' ? await store.open(at) : null;
    if (!dir) return null;
    const found = pluginEntries(await filesUnder(dir.path));
    if (found.commands.join('\n') !== (own?.[0] ?? '')) return null; // có file lệnh ngoài lệnh của lượt
    return { ...dir, name: PLUGIN_NAME, commands: commands.map(([n]) => n), skills: found.skills };
  };
}

export interface PluginSlotDeps {
  git: GitClient;
  store: PluginStore;
  project(id: string): TeamProjectRef | undefined;
  onError(err: unknown): void;
  /** Nội dung `prompt_file` như lõi ghi vào snapshot; vắng → chỉ xét `prompt` viết thẳng. */
  promptFile?: SnapshotSources['promptFile'] | undefined;
  /** Ném khi file lệnh trong `read` khác bản cổng tạo session đã kiểm cho đúng `entry` này; vắng → workflow của project không gọi được lệnh. */
  assertCommands?: ((entry: WorkflowEntry, calls: readonly SlashCall[], read: PluginRead | null) => void) | undefined;
}

class TooLarge extends Error {}
/** Có bước cần `CLAUDE.md` hoặc skill của nhóm mà không đọc được (T-07-30); khác với repo không có file. `lostBase`: branch base không còn, project không có remote để fetch lại. */
class TeamUnreadable extends Error {
  readonly lostBase: string | null;
  constructor(message: string, lostBase: string | null = null) {
    super(message);
    this.lostBase = lostBase;
  }
}

/** `raw`: byte ở commit theo đường dẫn trong repo, trước khi làm sạch. */
export interface PluginRead { snapshot: PluginSnapshot; changes: PluginChange[]; raw: ReadonlyMap<string, Uint8Array> }

const RULES = 'CLAUDE.md';

/** `CLAUDE.md` là symlink tới file khác trong repo, như `AGENTS.md`: nội dung file đó ở cùng commit (F07 R1d). Đích ra ngoài repo hay có tên nhạy cảm → null. */
async function linkedRules(git: GitClient, root: string, sha: string): Promise<Uint8Array | null> {
  const to = await readLinkedFileAt(git, root, sha, RULES, PLUGIN_LIMITS.maxMarkdownBytes);
  return to === null || to.path.split('/').some((s) => sensitiveName(s) !== null) ? null : to.data;
}

/** Đọc `.claude/` và CLAUDE.md (hoặc chỉ những phần `only` chọn) ở một commit, lọc và làm sạch, không ghi gì; null = không có gì để chép. */
async function readAt(git: GitClient, root: string, sha: string, only: (prefix: string) => boolean = () => true): Promise<PluginRead | null> {
  const changes: PluginChange[] = [];
  const raw = new Map<string, Uint8Array>();
  let found = 0;
  const reader = createPluginSnapshot({
    async readFiles(r, at, prefixes) {
      const { maxMarkdownBytes, ...limits } = PLUGIN_LIMITS;
      // Bỏ `/` cuối: `.claude/skills` là symlink hay submodule thì thấy chính nó để ghi vào manifest.
      const t = await readTreeFiles(git, r, at, prefixes.filter(only).map((p) => p.replace(/\/$/, '')), limits);
      if ('tooLarge' in t) throw new TooLarge(`${t.tooLarge.files} file, ${t.tooLarge.bytes} byte (trần ${limits.maxFiles} file, ${limits.maxBytes} byte)`);
      const big = t.files.find((f) => f.path.toLowerCase().endsWith('.md') && f.data.length > maxMarkdownBytes);
      if (big) throw new TooLarge(`${big.path} ${big.data.length} byte (trần mỗi file .md ${maxMarkdownBytes} byte)`);
      found = t.files.length + t.skipped.length;
      const linked = t.skipped.some((s) => s.path === RULES && s.kind === 'symlink') ? await linkedRules(git, r, at) : null;
      const files = linked === null ? t.files : [...t.files, { path: RULES, data: linked }];
      for (const s of t.skipped) if (linked === null || s.path !== RULES) changes.push({ file: s.path, line: 0, kind: 'file_dropped', detail: s.kind });
      for (const f of files) raw.set(f.path, f.data);
      return safeEntries(files, changes);
    },
  });
  const s = await reader.snapshot(root, sha);
  return !s || found === 0 ? null : { snapshot: s, changes: [...changes, ...s.changes], raw };
}

const COMMANDS = '.claude/commands/';

/** Không đọc được commit cấu hình: báo lỗi khi có bước cần phần của nhóm; repo chưa có commit nào thì chưa có gì để đọc. */
async function teamMayBeAbsent(git: GitClient, project: TeamProjectRef, team: readonly TeamFile[]): Promise<null> {
  if (team.length > 0 && (await configCommitOf(git, project.path, 'HEAD')) !== null) throw new TeamUnreadable(`không có ${configRef(project)} ở máy này`, project.remote === null ? project.baseBranch : null);
  return null;
}

/** Ghép lệnh và phần của nhóm; trần của cây nguồn tính chung. */
function joinReads(own: PluginRead, team: PluginRead): PluginRead {
  const raw = new Map([...own.raw, ...team.raw]);
  const bytes = [...raw.values()].reduce((n, d) => n + d.length, 0);
  if (raw.size > PLUGIN_LIMITS.maxFiles || bytes > PLUGIN_LIMITS.maxBytes) throw new TooLarge(`${raw.size} file, ${bytes} byte (trần ${PLUGIN_LIMITS.maxFiles} file, ${PLUGIN_LIMITS.maxBytes} byte)`);
  const files = [...own.snapshot.files, ...team.snapshot.files];
  const { projectInstructions } = team.snapshot;
  const changes = [...own.changes, ...team.changes];
  return { snapshot: { configSha: own.snapshot.configSha, files, projectInstructions, changes, hash: pluginHash(files, projectInstructions) }, changes, raw };
}

/**
 * Plugin của một session có commit cấu hình `sha`. Lệnh đọc ở `sha`; `.claude/skills` và CLAUDE.md luôn đọc ở branch base của project
 * (F06 R2b, F07 R1d): session tách ra hay sửa tiếp trong PR có commit cấu hình do agent hoặc người khác ghi, chưa ai duyệt, nên không được
 * tự đổi quy tắc và skill. `team`: phần của nhóm mà có bước dùng; không đọc được thì ném thay vì trả như repo không có file.
 */
export async function readPlugin(git: GitClient, project: TeamProjectRef, sha: string, team: readonly TeamFile[] = []): Promise<PluginRead | null> {
  const ref = configRef(project);
  const base = await configCommitOf(git, project.path, ref);
  if (base === null) await teamMayBeAbsent(git, project, team);
  const same = base === sha;
  const own = await readAt(git, project.path, sha, (p) => same || p === COMMANDS);
  const shared = same ? own : base === null ? null : await readAt(git, project.path, base, (p) => p !== COMMANDS);
  const dropped = shared?.changes.find((c) => c.kind === 'file_dropped' && (team as readonly string[]).includes(c.file));
  if (dropped) throw new TeamUnreadable(`${dropped.file} ở ${ref} bị bỏ: ${dropped.detail ?? 'không đọc được'}`);
  if (same) return own;
  return own && shared ? joinReads(own, shared) : (own ?? shared);
}

/** Không đọc được phần plugin mà workflow cần → `validation_failed` `plugin_too_large` / `plugin_failed`. */
const pluginMessage = (err: unknown): string =>
  `Không dựng được plugin snapshot từ .claude/ và CLAUDE.md của repo: ${err instanceof Error ? err.message : String(err)}`.slice(0, 2000);
const pluginFailure = (err: unknown): ApiFailure =>
  err instanceof TeamUnreadable
    ? new ApiFailure(apiError('validation_failed', `Không đọc được quy tắc hoặc skill của nhóm: ${err.message}`, { reason: 'team_rules_unreadable', ...(err.lostBase !== null && { details: { lostBase: err.lostBase } }) }))
    : new ApiFailure(apiError('validation_failed', pluginMessage(err), { reason: err instanceof TooLarge ? 'plugin_too_large' : 'plugin_failed' }));

const entriesOf = (s: PluginSnapshot | undefined): Pick<WorkflowPlugin, 'name' | 'commands' | 'skills'> => ({ name: PLUGIN_NAME, ...pluginEntries(s?.files.map((f) => f.path) ?? []) });

const PREVIEW_CACHE_MAX = 20;

/** Port `PreviewPorts.plugin` (T-06-33): cùng cách đọc với lúc tạo session, không ghi thư mục. Nội dung một commit không đổi nên nhớ lại. */
export function pluginPreview(d: Pick<PluginSlotDeps, 'git' | 'project'>): (req: { projectId: string; sha?: string; team?: readonly TeamFile[] }) => Promise<WorkflowPlugin | null> {
  const cache = new Map<string, WorkflowPlugin>();
  return async ({ projectId, sha: at, team = [] }) => {
    const p = d.project(projectId);
    if (!p) return null;
    try {
      const sha = await configCommitOf(d.git, p.path, configRef({ ...p, ...(at === undefined ? {} : { configAt: at }) }));
      if (sha === null) return await teamMayBeAbsent(d.git, p, team);
      const key = `${p.path}\n${sha}\n${(await configCommitOf(d.git, p.path, configRef(p))) ?? ''}\n${team.join()}`;
      const hit = cache.get(key);
      if (hit) return hit;
      const r = await readPlugin(d.git, p, sha, team);
      const plugin = { ...entriesOf(r?.snapshot), changes: r?.changes ?? [] };
      if (cache.size >= PREVIEW_CACHE_MAX) cache.clear();
      cache.set(key, plugin);
      return plugin;
    } catch (err) {
      throw pluginFailure(err);
    }
  };
}

/** Khe `plugin`: null = session không project, hoặc repo không có command, skill, CLAUDE.md. */
export function pluginSnapshotSlot(d: PluginSlotDeps): SnapshotSlot {
  const build = async ({ entry }: SnapshotScope, project: TeamProjectRef, sha: string, textOf: PromptTextOf): Promise<PluginSlot | null> => {
    const w = entry.workflow;
    const calls = workflowSlashCalls(w, textOf);
    const r = await readPlugin(d.git, project, sha, workflowTeamFiles(w)).catch((err: unknown) => {
      throw calls.length > 0 ? pluginFailure(err) : err;
    });
    assertWorkflowCommands(w, entriesOf(r?.snapshot), textOf);
    if (entry.source !== 'built-in' && calls.length > 0) {
      if (!d.assertCommands) throw pluginFailure(new Error('chưa nối phép kiểm file lệnh'));
      d.assertCommands(entry, calls, r);
    }
    if (!r) return null;
    const { snapshot: s, changes: all } = r;
    const base = turnSnapshot(s);
    await d.store.put(base);
    const commands: [string, string][] = [];
    for (const name of new Set(calls.flatMap((c) => (c.dynamic ? [] : [commandName(c.token, PLUGIN_NAME)])))) {
      const own = turnSnapshot(s, name);
      await d.store.put(own);
      commands.push([name, own.hash]);
    }
    return { hash: base.hash, ...(commands.length > 0 ? { commands } : {}), configSha: sha, files: base.files.length + commands.length, changeCount: all.length, changes: all.slice(0, CHANGES_MAX) };
  };
  return {
    key: 'plugin',
    async build(scope): Promise<PluginSlot | null> {
      const p = scope.projectId === null ? undefined : d.project(scope.projectId);
      const w = scope.entry.workflow;
      const texts = new Map<string, string | null | undefined>();
      for (const f of agentSteps(w).flatMap((s) => s.with.prompt_file ?? [])) if (!texts.has(f)) texts.set(f, await d.promptFile?.(scope, f));
      const textOf = (f: string) => texts.get(f) ?? undefined;
      // Session không project, hoặc repo chưa có commit cấu hình: không có lệnh nào của repo.
      if (!p) return (assertWorkflowCommands(w, entriesOf(undefined), textOf), null);
      let sha: string | null = null;
      try {
        sha = await configCommitOf(d.git, p.path, configRef({ ...p, ...(scope.configAt === undefined ? {} : { configAt: scope.configAt }) }));
        return sha === null ? (assertWorkflowCommands(w, entriesOf(undefined), textOf), await teamMayBeAbsent(d.git, p, workflowTeamFiles(w))) : await build(scope, p, sha, textOf);
      } catch (err) {
        if (err instanceof ApiFailure) throw err;
        // Kho git hỏng thì không biết repo có gì: dừng, không chạy thiếu CLAUDE.md và lệnh.
        if (workflowNeedsPlugin(w, textOf) || err instanceof RepoObjectError) throw pluginFailure(err);
        d.onError(new Error(`engine-host: ${pluginMessage(err)}`, { cause: err }));
        return { configSha: sha, error: err instanceof TooLarge ? 'too_large' : 'failed' };
      }
    },
  };
}
