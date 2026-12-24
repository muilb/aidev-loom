// Engine giả của màn Memory (F15 §6; T-15-17) cho dev server và test: `memory.list / get / lint` như handler T-15-16 —
// mục nhóm + cá nhân (episode chỉ khi hỏi `scope: local`), thứ tự nhóm < cá nhân < episode rồi theo `id`, cursor = khoá
// mục cuối trang (chữ trần; engine thật mã hoá base64url). Mọi chữ trả về đã che secret (INV-12), trừ khi `raw` (để test
// màn tự che lần nữa). Lọc `path` giả: so đúng chuỗi hoặc tiền tố trước `*` (glob thật ở engine). Mục sai định dạng chỉ
// có ở `memory.lint` (R18).
import { ApiFailure, apiError, redactSecrets, type ApiOutput, type ApiParsedInput, type MemoryLintIssue, type MemoryScope, type MemoryUnit } from '@aidev/contracts';
import { FAKE_PROJECT_IDS } from '../projects/fake.ts';

export interface FakeMemoryStore {
  units: MemoryUnit[];
  issues: MemoryLintIssue[];
  /** Lý do "cần xác minh" theo `id` (R42). */
  needsVerify?: Record<string, string>;
  usage?: Record<string, { injected: number; read: number }>;
  /** `null` = project chưa có kho (`.aidev/memory`). */
  treeHash?: string | null;
}

export interface FakeMemoryOptions {
  stores?: Record<string, FakeMemoryStore>;
  /** Không che secret: giả một engine trả bản thô, để thấy màn vẫn che. */
  raw?: boolean;
}

type Handlers = {
  'memory.list': (i: ApiParsedInput<'memory.list'>) => ApiOutput<'memory.list'>;
  'memory.get': (i: ApiParsedInput<'memory.get'>) => ApiOutput<'memory.get'>;
  'memory.lint': (i: ApiParsedInput<'memory.lint'>) => ApiOutput<'memory.lint'>;
};

const RANK: Readonly<Record<MemoryScope, number>> = { team: 0, personal: 1, wiki: 2, local: 3 };
const keyOf = (u: MemoryUnit) => `${RANK[u.scope]}${u.id}`;
const EMPTY: FakeMemoryStore = { units: [], issues: [], treeHash: null };

function cover(u: MemoryUnit): MemoryUnit {
  const r = redactSecrets;
  return { ...u, id: r(u.id), title: r(u.title), summary: r(u.summary), ...(u.body === undefined ? {} : { body: r(u.body) }), paths: u.paths.map(r), tags: u.tags.map(r), links: u.links.map(r) };
}

function pathMatches(u: MemoryUnit, path: string): boolean {
  const star = path.indexOf('*');
  return u.paths.some((p) => (star < 0 ? p === path || p.startsWith(path) || path.startsWith(p.split('*')[0] ?? p) : p.startsWith(path.slice(0, star))));
}

export function createFakeMemory({ stores = defaultFakeMemoryStores(), raw = false }: FakeMemoryOptions = {}): { handlers: Handlers } {
  const show = (u: MemoryUnit) => (raw ? u : cover(u));
  const store = (projectId: string) => stores[projectId] ?? EMPTY;
  const verifyOf = (s: FakeMemoryStore, u: MemoryUnit) => s.needsVerify?.[u.id] ?? null;
  const usageOf = (s: FakeMemoryStore, u: MemoryUnit) => s.usage?.[u.id] ?? { injected: 0, read: 0 };
  return {
    handlers: {
      'memory.list': ({ projectId, filter: f = {}, cursor, limit }) => {
        const s = store(projectId);
        const after = cursor ?? '';
        const rows = s.units
          .filter((u) => (f.scope === undefined ? u.scope === 'team' || u.scope === 'personal' : u.scope === f.scope))
          .filter((u) => keyOf(u) > after)
          .filter((u) => f.type === undefined || u.kind === f.type)
          .filter((u) => f.status === undefined || u.status === f.status)
          .filter((u) => f.tag === undefined || u.tags.some((t) => t.toLowerCase() === f.tag?.toLowerCase()))
          .filter((u) => f.path === undefined || pathMatches(u, f.path))
          .filter((u) => f.needsVerify === undefined || (verifyOf(s, u) !== null) === f.needsVerify)
          .sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        return {
          items: page.map((u) => {
            const p = show(u);
            const { injected, read } = usageOf(s, u);
            return { id: p.id, scope: p.scope, tier: p.tier, kind: p.kind, title: p.title, summary: p.summary, tags: p.tags, status: p.status, needsVerify: verifyOf(s, u), path: p.provenance.path ?? null, injected30d: injected, read30d: read };
          }),
          nextCursor: last && rows.length > page.length ? keyOf(last) : null,
        };
      },
      'memory.get': ({ projectId, id }) => {
        const s = store(projectId);
        const u = s.units.find((x) => show(x).id === id);
        if (!u) throw new ApiFailure(apiError('not_found', 'Không có mục memory này ở commit cấu hình của project', { reason: 'memory_not_found' }));
        const mark = verifyOf(s, u);
        const { injected, read } = usageOf(s, u);
        return {
          unit: show(mark === null ? u : { ...u, needsVerify: { reason: mark } }),
          backlinks: s.units.filter((x) => x.links.includes(u.id)).map((x) => show(x).id).sort(),
          injected30d: injected,
          read30d: read,
          lastSessionId: null,
        };
      },
      'memory.lint': ({ projectId }) => {
        const s = store(projectId);
        return { treeHash: s.treeHash === undefined ? 'a1b2c3d4e5f6' : s.treeHash, units: s.units.filter((u) => u.scope === 'team').length, issues: s.issues.slice(0, 500), truncated: s.issues.length > 500 };
      },
    },
  };
}

/** Mục nhóm mẫu (`.aidev/memory/<file>.md`). */
export function fakeMemoryUnit(id: string, over: Partial<MemoryUnit> = {}): MemoryUnit {
  return {
    id,
    tier: 'semantic',
    scope: 'team',
    kind: 'convention',
    title: id,
    summary: '',
    paths: [],
    tags: [],
    links: [],
    status: 'active',
    provenance: { source: 'team', version: 'a1b2c3d4e5f6', path: `.aidev/memory/${id}.md` },
    ...over,
  };
}

/** Kho của `web-shop`: bốn mục nhóm, một mục cá nhân, một episode, một file sai định dạng; `api` chưa có kho. */
export function defaultFakeMemoryStores(): Record<string, FakeMemoryStore> {
  const refresh = fakeMemoryUnit('auth-refresh-race', {
    kind: 'pitfall',
    title: 'Refresh token phải đi qua TokenService',
    summary: 'Gọi thẳng /oauth/refresh từ hai tab gây race, mất phiên.',
    body: 'Luôn gọi TokenService.refresh(); không gọi fetch tới /oauth/refresh.\nXem [[auth-moc]].',
    paths: ['src/auth/**'],
    tags: ['auth', 'token'],
    links: ['auth-moc'],
    provenance: { source: 'team', version: 'a1b2c3d4e5f6', path: '.aidev/memory/auth-refresh-race.md', sources: [{ pr: 812, sha: '3f2a1c9' }] },
  });
  return {
    [FAKE_PROJECT_IDS.webShop]: {
      units: [
        refresh,
        fakeMemoryUnit('auth-moc', { kind: 'moc', title: 'Xác thực (MOC)', summary: 'Bản đồ các mục về đăng nhập, token.', paths: ['src/auth/**'], tags: ['auth'], links: ['auth-refresh-race'] }),
        fakeMemoryUnit('api-error-shape', { title: 'Lỗi API trả {code, message}', summary: 'Mọi handler trả lỗi dạng {code, message}.', paths: ['src/api/**'], tags: ['api'] }),
        fakeMemoryUnit('legacy-cart', { kind: 'decision', title: 'Giỏ hàng lưu ở localStorage', summary: 'Quyết định cũ, đã thay bằng lưu ở server.', status: 'superseded', paths: ['src/cart/store.ts'], tags: ['cart'] }),
        fakeMemoryUnit('my-shortcuts', { scope: 'personal', kind: 'howto', title: 'Chạy test nhanh', summary: 'pnpm vitest run --changed', provenance: { source: 'personal', version: '1' } }),
        fakeMemoryUnit('ep-41', { scope: 'local', tier: 'episodic', kind: 'episode', title: 'Session 41', summary: 'Sửa lỗi refresh token.', provenance: { source: 'episodes', version: '41' } }),
      ],
      issues: [
        { severity: 'error', code: 'invalid_format', file: '.aidev/memory/cache-ttl.md', unitId: 'cache-ttl', field: 'summary', message: 'Phải nằm trên một dòng' },
        { severity: 'warning', code: 'orphan', file: '.aidev/memory/api-error-shape.md', unitId: 'api-error-shape', field: null, message: 'Mục không thuộc MOC nào và không có liên kết' },
      ],
      needsVerify: { 'api-error-shape': 'src/api/errors.ts đã bị xoá ở commit base' },
      usage: { 'auth-refresh-race': { injected: 12, read: 5 } },
    },
  };
}
