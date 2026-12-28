// Session dừng vì thoát app còn chạy tiếp được, cho banner F16 R20 (T-16-26): `failed: interrupted` + `resumable`
// (Thoát ngay, crash) và `paused` với `pauseReason = app_quit` (Dừng ở ranh giới bước, R18).
//
// Đọc đủ trang như hộp Thoát của desktop: bỏ sót một session là "… tất cả" không chạy nó mà người dùng không biết.
// `session.tree` không có chat (F01 R2) nên đọc thêm `chat.list`. Node của cây đã có đủ trường thì không gọi
// `session.get`; dòng chat không có lý do dừng, và engine cũ chưa điền → hỏi `session.get` từng cái.
import type { ChatListItem, SessionNode } from '@aidev/contracts';
import type { EngineTransport } from '../engine/transport.ts';

export type StopKind = 'interrupted' | 'paused';

export interface StoppedSession {
  id: string;
  title: string;
  kind: StopKind;
}

type Reasons = Partial<Pick<SessionNode, 'stateReason' | 'resumable' | 'pauseReason'>>;
type Candidate = Pick<SessionNode, 'id' | 'title' | 'state'> & Reasons;

/** Số `session.get` tối đa lúc mở app (session cũ nằm cuối danh sách). */
export const STOPPED_DETAIL_MAX = 100;

const isStopped = (s: { state: string; archived: boolean }): boolean => !s.archived && (s.state === 'failed' || s.state === 'paused');
const isKnown = (s: Candidate): boolean => (s.state === 'paused' ? s.pauseReason !== undefined : s.stateReason !== undefined && s.resumable !== undefined);

function kindOf(s: Candidate): StopKind | null {
  if (s.state === 'paused') return s.pauseReason === 'app_quit' ? 'paused' : null;
  return s.state === 'failed' && s.stateReason === 'interrupted' && s.resumable === true ? 'interrupted' : null;
}

async function fromTree(engine: EngineTransport): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const add = (roots: readonly SessionNode[]): void => {
    for (const r of roots) out.push(...[r, ...(r.children ?? [])].filter(isStopped));
  };
  const tree = await engine.call('session.tree', {});
  const folders = [{ id: null as string | null, ...tree.loose }, ...tree.projects.map((p) => ({ id: p.project.id, roots: p.roots, nextCursor: p.nextCursor }))];
  for (const folder of folders) {
    add(folder.roots);
    let cursor = folder.nextCursor;
    while (cursor !== null) {
      const next = await engine.call('session.tree', { projectId: folder.id, cursor });
      const page = folder.id === null ? next.loose : next.projects.find((p) => p.project.id === folder.id);
      add(page?.roots ?? []);
      cursor = page?.nextCursor ?? null;
    }
  }
  return out;
}

async function fromChats(engine: EngineTransport): Promise<Candidate[]> {
  const out: Candidate[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: ChatListItem[]; nextCursor: string | null } = await engine.call('chat.list', { limit: 100, ...(cursor === null ? {} : { cursor }) });
    out.push(...page.items.filter(isStopped).map(({ id, title, state }) => ({ id, title, state })));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return out;
}

/** Đọc lỗi ở một nguồn → bỏ nguồn đó, không chặn mở app và không mất nguồn kia. */
export async function findStoppedSessions(engine: EngineTransport): Promise<StoppedSession[]> {
  const none = (): Candidate[] => [];
  const found = (await Promise.all([fromTree(engine).catch(none), fromChats(engine).catch(none)])).flat();
  const unique = [...new Map(found.map((s) => [s.id, s])).values()];
  const ask = new Set(unique.filter((s) => !isKnown(s)).slice(0, STOPPED_DETAIL_MAX));
  const checked = await Promise.all(unique.map((s) => (ask.has(s) ? engine.call('session.get', { sessionId: s.id }).catch(() => s) : s)));
  return checked.flatMap((s) => {
    const kind = kindOf(s);
    return kind === null ? [] : [{ id: s.id, title: s.title, kind }];
  });
}
