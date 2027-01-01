// Chọn trang mục lục cho một bài học (F15 R39): MOC có `paths` khớp; không có hay đầy thì `lesson-moc`, `lesson-moc-2`…
import { globSegments, globWithin, GlobWorkError, Work } from '@aidev/service-memory-retrieval';
import type { TeamEntry } from '@aidev/service-memory';

const MOC_WORK = 2_000_000;
export const LESSON_MOC = 'lesson-moc';

const live = (e: TeamEntry): boolean => e.frontmatter.type === 'moc' && e.frontmatter.status === 'active';

/** Mọi mục đi tới được từ một MOC, qua cả các MOC con. */
function reach(from: TeamEntry, byId: ReadonlyMap<string, TeamEntry>): Set<string> {
  const seen = new Set<string>();
  const queue = [from];
  for (let m = queue.pop(); m; m = queue.pop()) {
    for (const id of m.links) {
      const child = byId.get(id);
      if (!seen.has(id) && child && live(child)) queue.push(child);
      seen.add(id);
    }
  }
  return seen;
}

function covers(moc: TeamEntry, paths: readonly string[], work: Work): boolean {
  const scope = moc.frontmatter.paths.map(globSegments);
  return paths.some((p) => scope.some((m) => globWithin(globSegments(p), m, work)));
}

/** Đã có trang mục lục nào dẫn tới mục này chưa. */
export const isListed = (id: string, byId: ReadonlyMap<string, TeamEntry>): boolean => [...byId.values()].some((e) => live(e) && e.links.includes(id));

/** Tiêu đề các mục đang dùng trong trang mục lục có `paths` khớp, rồi các mục ở trang khác mà chính nó có `paths` khớp (F06 R21). */
export function lessonTitles(paths: readonly string[], entries: readonly TeamEntry[]): string[] {
  const byId = new Map(entries.map((e) => [e.frontmatter.id, e]));
  const work = new Work(MOC_WORK);
  const listed = (mocs: readonly TeamEntry[]): TeamEntry[] => mocs.flatMap((m) => m.links.flatMap((id) => byId.get(id) ?? []));
  const usable = (e: TeamEntry): boolean => e.frontmatter.type !== 'moc' && e.frontmatter.status === 'active';
  try {
    const own = listed(entries.filter(live)).filter((e) => usable(e) && covers(e, paths, work));
    return [...new Set([...listed(matchingMocs(paths, byId)).filter(usable), ...own].map((e) => e.frontmatter.title))];
  } catch (err) {
    if (err instanceof GlobWorkError) return [];
    throw err;
  }
}

/** MOC cần thêm dòng, theo `id`. MOC mẹ đã dẫn tới một MOC con cũng khớp thì chỉ thêm vào MOC con. */
export function matchingMocs(paths: readonly string[], byId: ReadonlyMap<string, TeamEntry>): TeamEntry[] {
  const work = new Work(MOC_WORK);
  try {
    const hits = [...byId.values()].filter((e) => live(e) && covers(e, paths, work)).sort((a, b) => (a.frontmatter.id < b.frontmatter.id ? -1 : 1));
    const below = new Map(hits.map((m) => [m, reach(m, byId)]));
    // Hai MOC dẫn tới nhau thì giữ cái đứng trước, để không mất cả hai.
    return hits.filter((m, i) => !hits.some((o, j) => o !== m && below.get(m)?.has(o.frontmatter.id) && !(i < j && below.get(o)?.has(m.frontmatter.id))));
  } catch (err) {
    if (err instanceof GlobWorkError) return [];
    throw err;
  }
}
