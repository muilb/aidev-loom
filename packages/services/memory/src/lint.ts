// Lint tất định của kho memory nhóm (F15 R21; T-15-13). `lintMemory` là hàm thuần trên kho đã đọc và danh sách file của cùng
// commit: không DB, không git, không LLM; `memory.lint`, `aidev-cli memory lint` và `verify` (T-15-14) dùng chung.
// Lỗi R15 và `id` trùng do `team-source.ts` tìm. Chữ của repo trong thông báo đi qua `safeLine` (che secret, bỏ ký tự ẩn).
import { MEMORY_LINT_WARNINGS, type MemoryLintIssue } from '@aidev/contracts';
import { formatIssue, MEMORY_DIR, type TeamEntry } from './entry.ts';
import { fileIndex, globSegments, globWithin, GlobWorkError, Work } from './path-glob.ts';
import type { TeamMemory, TeamSource } from './team-source.ts';
import { safeLine } from './text.ts';

/** Mọi đường dẫn ở một commit, từ gốc repo, dấu `/`; submodule có `/` ở cuối. Không đọc đủ được → ném. */
export type RepoFiles = (root: string, sha: string) => Promise<readonly string[]>;

/** Trần số bước so glob cho mỗi phép kiểm (chống `paths` dựng khéo). Quá trần → lỗi, không coi là sạch. */
export const LINT_WORK = 50_000_000;
/** Số tên nêu trong một thông báo; còn lại chỉ đếm. */
const NAMED = 5;

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function names(items: readonly string[], sep = ', '): string {
  const shown = items.slice(0, NAMED).map((s) => safeLine(s, 80) || '(ký tự ẩn)').join(sep);
  return items.length > NAMED ? `${shown} và ${items.length - NAMED} mục khác` : shown;
}

function issue(e: TeamEntry, code: MemoryLintIssue['code'], field: string | undefined, message: string): MemoryLintIssue {
  const warning = MEMORY_LINT_WARNINGS.some((w) => w === code);
  return { ...formatIssue(e.path, message, { code, unitId: e.frontmatter.id, ...(field === undefined ? {} : { field }) }), severity: warning ? 'warning' : 'error' };
}

/** `id` có file trong kho, kể cả mục sai định dạng hay trùng `id`: file đó đã có lỗi riêng, link tới nó không phải link hỏng. */
function storedIds(entries: readonly TeamEntry[], files: readonly string[]): Set<string> {
  const ids = new Set(entries.map((e) => e.frontmatter.id));
  for (const f of files) if (f.startsWith(`${MEMORY_DIR}/`) && f.endsWith('.md')) ids.add(f.slice(f.lastIndexOf('/') + 1, -3));
  return ids;
}

function brokenLinks(e: TeamEntry, stored: ReadonlySet<string>): MemoryLintIssue[] {
  const { related, supersedes } = e.frontmatter;
  const inBody = e.links.filter((id) => !related.includes(id));
  return ([['related', related], ['supersedes', supersedes], ['body', inBody]] as const).flatMap(([field, ids]) => {
    const missing = [...new Set(ids)].filter((id) => !stored.has(id));
    return missing.length === 0 ? [] : [issue(e, 'broken_link', field, `Trỏ tới mục không có trong kho: ${names(missing)}`)];
  });
}

/** Duyệt sâu theo `supersedes`: gặp lại mục đang mở là một vòng. Mỗi vòng có ít nhất một mục bị báo, mỗi mục báo tối đa một lần. */
function supersedesCycles(entries: readonly TeamEntry[]): MemoryLintIssue[] {
  const byId = new Map(entries.map((e) => [e.frontmatter.id, e]));
  const state = new Map<string, 'open' | 'done'>();
  const cycles = new Map<string, string[]>();
  for (const root of [...byId.keys()].sort()) {
    const open: { id: string; next: string[] }[] = [];
    const enter = (id: string) => {
      state.set(id, 'open');
      open.push({ id, next: [...(byId.get(id)?.frontmatter.supersedes ?? [])].sort().reverse() });
    };
    if (!state.has(root)) enter(root);
    for (let top = open.at(-1); top; top = open.at(-1)) {
      const to = top.next.pop();
      if (to === undefined) {
        state.set(top.id, 'done');
        open.pop();
      } else if (state.get(to) === 'open') {
        if (!cycles.has(top.id)) cycles.set(top.id, open.slice(open.findIndex((o) => o.id === to)).map((o) => o.id));
      } else if (byId.has(to) && !state.has(to)) enter(to);
    }
  }
  return [...cycles].map(([id, ring]) => issue(byId.get(id) as TeamEntry, 'supersedes_cycle', 'supersedes', `Thành vòng: ${names([...ring, ...ring.slice(0, 1)], ' → ')}`));
}

/** Mục đã bỏ (`deprecated`, `superseded`): giữ lại để tra cứu, không cần thuộc MOC hay còn khớp file (Owner chốt 2026-12-23; T-15-20). */
const retired = (e: TeamEntry): boolean => e.frontmatter.status !== 'active';

/**
 * Mồ côi: mục `active` mà không mục nào (kể cả MOC, kể cả mục đã bỏ) trỏ tới, và không trỏ tới mục nào có trong kho. Liên kết là
 * `related`, `[[id]]` trong thân và `supersedes`: mục cũ chỉ được mục mới trỏ qua `supersedes` thì không mồ côi.
 */
function orphans(entries: readonly TeamEntry[], stored: ReadonlySet<string>): MemoryLintIssue[] {
  const linked = new Set<string>();
  for (const e of entries) {
    const { id: self, supersedes } = e.frontmatter;
    for (const id of [...e.links, ...supersedes]) if (id !== self && stored.has(id)) linked.add(id).add(self);
  }
  return entries.filter((e) => !retired(e) && !linked.has(e.frontmatter.id)).map((e) => issue(e, 'orphan', undefined, 'Không thuộc trang mục lục (moc) nào và không có liên kết nào'));
}

function duplicateTitles(entries: readonly TeamEntry[]): MemoryLintIssue[] {
  const groups = new Map<string, TeamEntry[]>();
  for (const e of entries) {
    if (e.frontmatter.status !== 'active') continue;
    const title = e.frontmatter.title.normalize('NFC');
    const same = groups.get(title);
    if (same) same.push(e);
    else groups.set(title, [e]);
  }
  return [...groups.values()].filter((g) => g.length > 1).flatMap((g) => {
    const ids = g.map((e) => e.frontmatter.id).sort();
    return g.map((e) => issue(e, 'duplicate_title', 'title', `Cùng title với ${g.length - 1} mục active khác, trong nhóm: ${names(ids)}`));
  });
}

async function deadPaths(entries: readonly TeamEntry[], files: readonly string[], work: Work): Promise<MemoryLintIssue[]> {
  const index = fileIndex(files);
  const known = new Map<string, boolean>();
  const out: MemoryLintIssue[] = [];
  for (const e of entries.filter((x) => !retired(x))) {
    const dead: string[] = [];
    for (const g of e.frontmatter.paths) {
      const hit = known.get(g) ?? (await index.matches(g, work));
      known.set(g, hit);
      if (!hit) dead.push(g);
    }
    if (dead.length > 0) out.push(issue(e, 'paths_no_match', 'paths', `Không khớp file nào ở commit này (glob chỉ có *, **, ?): ${names(dead)}`));
  }
  return out;
}

/** Mục đi tới được từ một MOC: MOC liệt kê thẳng, hoặc qua các MOC con mà nó liệt kê. */
function reachable(moc: TeamEntry, mocs: ReadonlyMap<string, TeamEntry>, work: Work): Set<string> {
  const seen = new Set<string>([moc.frontmatter.id]);
  const queue = [moc];
  for (let m = queue.pop(); m; m = queue.pop()) {
    work.spend(m.links.length + 1);
    for (const id of m.links) {
      const child = seen.has(id) ? undefined : mocs.get(id);
      seen.add(id);
      if (child) queue.push(child);
    }
  }
  return seen;
}

/**
 * MOC đang dùng thiếu mục `active` thuộc module của nó: có ít nhất một glob nằm trọn trong một glob của MOC. Mục rộng hơn module
 * (`src/**` với MOC `src/auth/**`) không tính. Mỗi MOC một cảnh báo.
 */
async function mocGaps(entries: readonly TeamEntry[], work: Work): Promise<MemoryLintIssue[]> {
  const mocs = new Map(entries.filter((e) => e.frontmatter.type === 'moc').map((e) => [e.frontmatter.id, e]));
  const members = entries.filter((e) => e.frontmatter.type !== 'moc' && e.frontmatter.status === 'active')
    .map(({ frontmatter: f }) => ({ id: f.id, globs: f.paths.map(globSegments) }));
  const out: MemoryLintIssue[] = [];
  for (const moc of mocs.values()) {
    if (moc.frontmatter.status !== 'active' || moc.frontmatter.paths.length === 0) continue;
    const has = reachable(moc, mocs, work);
    const scope = moc.frontmatter.paths.map(globSegments);
    const missing: string[] = [];
    for (const { id, globs } of members) {
      if (has.has(id)) continue;
      for (const g of globs) {
        if (work.due()) await work.rest();
        if (!scope.some((m) => globWithin(g, m, work))) continue;
        missing.push(id);
        break;
      }
    }
    missing.sort();
    if (missing.length > 0) out.push(issue(moc, 'moc_missing_entry', 'body', `Chưa liệt kê ${missing.length} mục có paths thuộc module: ${names(missing)}`));
  }
  return out;
}

/** Chạy một phép kiểm glob; hết số bước → một lỗi thay cho kết quả. */
async function bounded(what: string, maxWork: number, run: (work: Work) => Promise<MemoryLintIssue[]>): Promise<MemoryLintIssue[]> {
  try {
    return await run(new Work(maxWork));
  } catch (err) {
    if (!(err instanceof GlobWorkError)) throw err;
    return [formatIssue(MEMORY_DIR, `Chưa kiểm được ${what}: \`paths\` của kho có quá nhiều glob hoặc glob quá phức tạp`, { field: 'paths' })];
  }
}

/** `files`: mọi đường dẫn ở cùng commit với `memory`. Lỗi đứng trước cảnh báo, rồi theo file, mã, trường; không phụ thuộc thứ tự đầu vào. */
export async function lintMemory(memory: Pick<TeamMemory, 'entries' | 'issues'>, files: readonly string[], maxWork = LINT_WORK): Promise<MemoryLintIssue[]> {
  const { entries } = memory;
  const stored = storedIds(entries, files);
  const found = [
    ...memory.issues, ...entries.flatMap((e) => brokenLinks(e, stored)), ...supersedesCycles(entries), ...orphans(entries, stored), ...duplicateTitles(entries),
    ...(await bounded('`paths` có khớp file nào', maxWork, (w) => deadPaths(entries, files, w))),
    ...(await bounded('trang mục lục thiếu mục nào', maxWork, (w) => mocGaps(entries, w))),
  ];
  return found.sort((a, b) => byCode(a.severity, b.severity) || byCode(a.file ?? '', b.file ?? '') || byCode(a.code, b.code) || byCode(a.field ?? '', b.field ?? ''));
}

export interface MemoryLintReport {
  /** null = commit chưa có kho. */
  treeHash: string | null;
  /** Số mục hợp lệ. */
  units: number;
  /** Đủ mọi lỗi và cảnh báo, không cắt. */
  issues: MemoryLintIssue[];
}

/** Đọc kho ở một commit qua cổng rồi lint. Không đọc được commit, kho hay danh sách file → ném. */
export async function lintStore(team: Pick<TeamSource, 'inspect'>, files: RepoFiles, at: { root: string; configSha: string }): Promise<MemoryLintReport> {
  const memory = await team.inspect(at);
  if (memory.treeHash === null) return { treeHash: null, units: 0, issues: [] };
  return { treeHash: memory.treeHash, units: memory.units.length, issues: await lintMemory(memory, await files(at.root, at.configSha)) };
}
