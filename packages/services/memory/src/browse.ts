// Query `memory.list` và `memory.get` (F15 R55; T-15-16) cho màn Memory: mục ở commit cấu hình của project như `memory.lint`, không
// đọc working tree. Đọc thẳng từ nguồn, không qua index. Mục sai định dạng không có ở đây mà ở `memory.lint` (R18).
import { type ApiOutput, type ApiParsedInput, MEMORY_PAGE_MAX, type MemoryLoadRef, type MemoryScope, type MemorySource, type MemoryUnit } from '@aidev/contracts';
import { norm } from './context.ts';
import { fileIndex, globSegments, globWithin, GlobWorkError, Work } from './glob.ts';
import { LINT_WORK, lintMemory, type RepoFiles } from './lint.ts';
import { langOf } from './packer.ts';
import { byKey, decodeCursor, encodeCursor, fail, publicId, publicUnit, sortKey } from './public.ts';
import { foldText } from './search-text.ts';
import type { TeamSource } from './team-source.ts';
import type { UsageReader } from './usage-query.ts';
import type { VerifyMarker, VerifyMarks } from './verify.ts';

export interface BrowseDeps {
  sources: { team: TeamSource; episodes: MemorySource; personal: MemorySource };
  files: RepoFiles;
  /** Nhãn "cần xác minh" (R42); vắng = không mục nào có nhãn. */
  verify: VerifyMarker | undefined;
  usage: UsageReader;
}

/** Số ngày của số đếm (R55) và của "có thể bỏ" (R44). */
const DAYS = { counted: 30, unused: 90 } as const;
/** Số mục xét giữa hai lần nhường event loop, và số lượt kiểm "cần xác minh" chạy song song (mỗi lượt gọi git). */
const [BATCH, LANES] = [100, 4];
/** Mâu thuẫn mà lint R21 tìm được (R43); `memory.conflicts` của Jev có ở Phase 3. */
const CONFLICTS: ReadonlySet<string> = new Set(['supersedes_cycle', 'duplicate_title']);
const ORPHANS: ReadonlySet<string> = new Set(['orphan']);

type Filter = NonNullable<ApiParsedInput<'memory.list'>['filter']>;
type Check = (u: MemoryUnit) => boolean | Promise<boolean>;

/** `path` là file (hoặc thư mục, có `/` ở cuối): glob của mục khớp nó. `path` là glob: một glob của mục nằm trong nó hay bao nó. */
function pathCheck(path: string): Check {
  const work = new Work(LINT_WORK);
  const wanted = globSegments(path);
  const [one, glob] = [fileIndex([path]), /[*?]/.test(path)];
  return async (u) => {
    // `paths` của episode là tên file thật, không phải glob.
    if (u.tier === 'episodic') return glob ? u.paths.length > 0 && (await fileIndex(u.paths).matches(path, work)) : u.paths.includes(path);
    for (const p of u.paths) {
      if (!glob && (await one.matches(p, work))) return true;
      const own = glob ? globSegments(p) : [];
      if (glob && (globWithin(own, wanted, work) || globWithin(wanted, own, work))) return true;
    }
    return false;
  };
}

/** Mọi từ đều có trong mục, không phân biệt dấu và hoa thường. */
function textCheck(text: string): Check {
  const words = foldText(text).split(/\s+/).filter((w) => w !== '');
  return (u) => {
    const all = foldText([u.id, u.title, u.summary, ...u.tags, u.body ?? ''].join('\n'));
    return words.every((w) => all.includes(w));
  };
}

const chunk = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

async function marksOf({ verify }: BrowseDeps, ref: MemoryLoadRef, units: readonly MemoryUnit[]): Promise<VerifyMarks> {
  if (!verify || units.length === 0) return new Map();
  const lanes = chunk(units, Math.ceil(units.length / LANES));
  return new Map((await Promise.all(lanes.map((l) => verify(ref, l)))).flatMap((m) => [...m]));
}

/** Vắng `scope` = mục nhóm + cá nhân (R55); episode chỉ khi hỏi rõ `local`; `wiki` có ở Phase 3. */
async function unitsOf({ sources }: BrowseDeps, ref: MemoryLoadRef, scope: MemoryScope | undefined): Promise<MemoryUnit[]> {
  return [
    ...(scope === undefined || scope === 'team' ? (await sources.team.inspect(ref)).units : []),
    ...(scope === undefined || scope === 'personal' ? await sources.personal.load(ref) : []),
    ...(scope === 'local' ? await sources.episodes.load(ref) : []),
  ];
}

/** `id` mục nhóm bị lint báo một trong các mã. */
async function linted({ sources, files }: BrowseDeps, ref: MemoryLoadRef, codes: ReadonlySet<string>): Promise<Set<string>> {
  const issues = await lintMemory(await sources.team.inspect(ref), await files(ref.root, ref.configSha));
  return new Set(issues.flatMap((i) => (i.unitId !== null && codes.has(i.code) ? [i.unitId] : [])));
}

/** Phép lọc rẻ đứng trước. `needsVerify` không có ở đây vì phải gọi git. */
async function checksOf(d: BrowseDeps, ref: MemoryLoadRef, f: Filter, units: readonly MemoryUnit[]): Promise<Check[]> {
  const checks: Check[] = [];
  if (f.type !== undefined) checks.push((u) => u.kind === f.type);
  if (f.status !== undefined) checks.push((u) => u.status === f.status);
  if (f.tag !== undefined) {
    const tag = norm(f.tag);
    checks.push((u) => u.tags.some((t) => norm(t) === tag));
  }
  if (f.unused !== undefined) {
    const of = d.usage.counts(ref.projectId, units, DAYS.unused);
    checks.push((u) => (of(u).injected + of(u).read === 0) === f.unused);
  }
  for (const [want, codes] of [[f.conflicting, CONFLICTS], [f.orphan, ORPHANS]] as const) {
    if (want === undefined) continue;
    const ids = await linted(d, ref, codes);
    checks.push((u) => (u.scope === 'team' && ids.has(u.id)) === want);
  }
  if (f.lang !== undefined) checks.push((u) => langOf([u.title, u.summary, u.body ?? ''].join('\n')) === f.lang);
  if (f.text !== undefined) checks.push(textCheck(f.text));
  if (f.path !== undefined) checks.push(pathCheck(f.path));
  return checks;
}

async function passing(units: readonly MemoryUnit[], checks: readonly Check[]): Promise<MemoryUnit[]> {
  const out: MemoryUnit[] = [];
  for (const u of units) {
    let ok = true;
    for (const c of checks) if (!(ok = await c(u))) break;
    if (ok) out.push(u);
  }
  return out;
}

async function page(d: BrowseDeps, ref: MemoryLoadRef, { filter: f = {}, cursor, limit }: ApiParsedInput<'memory.list'>): Promise<ApiOutput<'memory.list'>> {
  const after = decodeCursor(cursor);
  const max = Math.min(limit, MEMORY_PAGE_MAX);
  const all = (await unitsOf(d, ref, f.scope)).map((u) => ({ key: sortKey(u.scope, u.id), u })).filter((x) => x.key > after).sort(byKey).map((x) => x.u);
  const checks = await checksOf(d, ref, f, all);
  const found: MemoryUnit[] = [];
  const marks = new Map<string, { reason: string }>();
  // Dừng khi đủ một trang và biết còn trang sau: không kiểm "cần xác minh" cho cả kho khi không cần.
  for (const batch of chunk(all, BATCH)) {
    if (found.length > max) break;
    await new Promise<void>((r) => setImmediate(r));
    const some = await passing(batch, checks);
    if (f.needsVerify === undefined) {
      found.push(...some);
      continue;
    }
    const m = await marksOf(d, ref, some);
    for (const [id, mark] of m) marks.set(id, mark);
    found.push(...some.filter((u) => m.has(u.id) === f.needsVerify));
  }
  const shown = found.slice(0, max);
  if (f.needsVerify === undefined) for (const [id, mark] of await marksOf(d, ref, shown)) marks.set(id, mark);
  const count = d.usage.counts(ref.projectId, shown, DAYS.counted);
  const end = shown.at(-1);
  return {
    items: shown.map((u) => {
      const { id, scope, tier, kind, title, summary, tags, status, provenance } = publicUnit(u);
      const { injected, read } = count(u);
      return { id, scope, tier, kind, title, summary, tags, status, needsVerify: marks.get(u.id)?.reason ?? null, path: provenance.path ?? null, injected30d: injected, read30d: read };
    }),
    nextCursor: end && found.length > shown.length ? encodeCursor(sortKey(end.scope, end.id)) : null,
  };
}

export async function listMemory(d: BrowseDeps, ref: MemoryLoadRef, input: ApiParsedInput<'memory.list'>): Promise<ApiOutput<'memory.list'>> {
  try {
    return await page(d, ref, input);
  } catch (err) {
    if (err instanceof GlobWorkError) throw fail('invalid_input', 'path_too_complex', 'Bộ lọc đường dẫn quá phức tạp với kho này');
    throw err;
  }
}

/** Tìm ở kho nhóm, rồi cá nhân, rồi episode: "thử truy xuất" và `memory.usage` trả cả ba loại `id`. */
export async function getMemory(d: BrowseDeps, ref: MemoryLoadRef, id: string): Promise<ApiOutput<'memory.get'>> {
  for (const scope of ['team', 'personal', 'local'] as const) {
    const units = await unitsOf(d, ref, scope);
    const u = units.find((x) => x.id === id);
    if (!u) continue;
    const mark = (await marksOf(d, ref, [u])).get(id);
    const { injected, read } = d.usage.counts(ref.projectId, [u], DAYS.counted)(u);
    return {
      unit: publicUnit(mark ? { ...u, needsVerify: mark } : u),
      backlinks: units.filter((x) => x.links.includes(id)).map((x) => publicId(x.id)).sort().slice(0, MEMORY_PAGE_MAX),
      injected30d: injected, read30d: read, lastSessionId: d.usage.lastSession(ref.projectId, u),
    };
  }
  throw fail('not_found', 'memory_not_found', 'Không có mục memory này ở commit cấu hình của project');
}
