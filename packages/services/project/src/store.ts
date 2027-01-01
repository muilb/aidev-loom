// Bảng `projects` (02 §10.1: id, name, path, created_at, settings_json). Phần còn lại của project (remote, base,
// danh tính, tin cậy, đã gỡ) nằm trong `settings_json` — migration 001 không có cột riêng cho chúng.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { type Db, DEFAULT_PROJECT_SETTINGS, type Project, type ProjectHealth, ProjectSchema, type ProjectSettingsV2, type TrustCommand, type WorkflowTrustFile } from '@aidev/contracts';
import type { ConfigHealth, TeamProjectRef } from '@aidev/service-config';
import { fitProject } from './fit.ts';
import { originAsk } from './origin-ask.ts';
import type { GitIdentity, OriginRecord } from './repo-port.ts';
import { redactOrigin, redactRemote } from './remote.ts';
import { parseProjectSettings } from './settings.ts';
import type { ProjectTrustReview, TeamUnreadable } from './trust-read.ts';

export interface ProjectMeta {
  remote: string | null;
  /**
   * Nơi lấy về và nơi đẩy lên thật của `origin` lúc thêm project (sau `insteadOf`, `pushurl`), để kiểm trước khi đẩy (F10 R5). Null = chưa ghi nhận:
   * project thêm trước khi app lưu trường này thì ghi ở lần kiểm kế tiếp khi mọi địa chỉ là repo `remote`, khác thì hỏi (`origin-check.ts`).
   */
  origin: OriginRecord | null;
  /** Địa chỉ `origin` lần kiểm gần nhất, khác mốc: chờ người dùng xác nhận (`project.confirmOrigin`). Null = khớp. */
  originToConfirm: OriginRecord | null;
  baseBranch: string | null;
  lastFetchAt: number | null;
  /**
   * Branch base của lần fetch được gần nhất (T-12-44). Khác `baseBranch` → base hiện tại chưa fetch: badge "base có thể cũ",
   * và `origin/<base>` vắng không bị báo ref nhóm mất. `lastFetchAt` vẫn giữ khi đổi base vì `configRef` dùng nó.
   */
  fetchedBase: string | null;
  identity: GitIdentity | null;
  /** Hash tập lệnh người dùng đã bấm "Tin cậy" (F12 R2); null = chưa tin cậy. */
  trustedCommandsHash: string | null;
  /** Hash tập lệnh ở commit cấu hình lần đọc gần nhất. */
  currentCommandsHash: string | null;
  /** Tập lệnh đã tin cậy (để tính diff "tin cậy lại", F12 R2b). */
  trustedCommands: TrustCommand[];
  /** Tập lệnh + commit cấu hình lần đọc gần nhất. */
  currentCommands: TrustCommand[];
  configSha: string | null;
  /** Guard lấy từ bản nhóm trong tập lệnh hiện tại / trong tập đã tin cậy (T-12-50): để hỏi tác giả ở đúng commit. */
  currentTeamGuards: string[];
  trustedTeamGuards: string[];
  /** Lần đọc gần nhất không đọc được bản nhóm (INV-21): coi như chưa tin cậy tới khi đọc lại được. */
  teamUnreadable: TeamUnreadable | null;
  /** Tập file workflow đã tin cậy (F12 R2d, `workflow-trust.ts`), mới nhất ở cuối; riêng với `trustedCommandsHash`. */
  trustedWorkflowFiles: WorkflowTrustFile[];
  /** Gỡ khỏi app (F12 R4): dòng giữ lại để session cũ vẫn xem được. */
  removedAt: number | null;
  /** Project thêm lúc `origin` không trả lời nên `baseBranch` là đoán; còn `true` thì lần nối được tới sẽ hỏi lại (T-12-69). */
  baseUnconfirmed: boolean;
  /** Branch mặc định `origin` trả lời lúc hỏi lại, khác `baseBranch`; người dùng chọn đổi hay giữ thì về null. */
  suggestedBase: string | null;
  /** Lần fetch base lỗi gần nhất, xoá khi fetch lại được (F10 R1c): khác null → badge "base có thể cũ" (R22). */
  fetchFailedAt: number | null;
  /** Phần sức khoẻ do `service-config` tính ở lần `projects.health` gần nhất (T-12-44); null = chưa đọc. */
  configHealth: ConfigHealth | null;
  /** Cấu hình project Phase 2 (T-12-14); ghi bằng `project.update.settings` (merge-patch). */
  settings: ProjectSettingsV2;
}

export interface ProjectRow {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  meta: ProjectMeta;
}

const EMPTY_META: ProjectMeta = {
  remote: null, origin: null, originToConfirm: null, baseBranch: null, lastFetchAt: null, fetchedBase: null, identity: null, trustedCommandsHash: null, currentCommandsHash: null,
  trustedCommands: [], currentCommands: [], configSha: null, currentTeamGuards: [], trustedTeamGuards: [], teamUnreadable: null, trustedWorkflowFiles: [], removedAt: null, baseUnconfirmed: false, suggestedBase: null, fetchFailedAt: null, configHealth: null,
  settings: DEFAULT_PROJECT_SETTINGS,
};

const COLS = 'id, name, path, created_at AS createdAt, settings_json AS settingsJson';
interface RawRow { id: string; name: string; path: string; createdAt: number; settingsJson: string | null }

function parseMeta(json: string | null): ProjectMeta {
  let v: Partial<ProjectMeta> = {};
  try {
    // `null`, số hay mảng (dữ liệu sửa tay) coi như rỗng, để `projects.list` không ném lỗi.
    const parsed: unknown = json ? JSON.parse(json) : null;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) v = parsed as Partial<ProjectMeta>;
  } catch {
    v = {};
  }
  // `settings` đọc từng khoá theo schema (bản ghi Phase 1 chưa có → mặc định).
  // Bản ghi trước T-12-44 chưa có `fetchedBase`: đã fetch được thì là base đang lưu (khi đó chưa đổi base được).
  const fetchedBase = v.fetchedBase !== undefined ? v.fetchedBase : v.lastFetchAt ? (v.baseBranch ?? null) : null;
  const files: unknown = v.trustedWorkflowFiles;
  const trustedWorkflowFiles = (Array.isArray(files) ? files : []).filter((f): f is WorkflowTrustFile => typeof f === 'object' && f !== null);
  // Địa chỉ được đưa về dạng gọn lúc đọc; lần lưu kế tiếp ghi dạng đó.
  const remote = typeof v.remote === 'string' ? { remote: redactRemote(v.remote) } : {};
  return { ...EMPTY_META, ...v, ...remote, origin: redactOrigin(v.origin), originToConfirm: redactOrigin(v.originToConfirm), fetchedBase, trustedWorkflowFiles, settings: parseProjectSettings(v.settings) };
}

const toRow = (r: RawRow): ProjectRow => ({ id: r.id, name: r.name, path: r.path, createdAt: r.createdAt, meta: parseMeta(r.settingsJson) });

/** Khoá so trùng đường dẫn: tuyệt đối, bỏ `\` cuối; Windows không phân biệt hoa thường. */
export function pathKey(p: string, platform: NodeJS.Platform = process.platform): string {
  const abs = platform === 'win32' ? path.win32.resolve(p) : path.posix.resolve(p);
  const trimmed = abs.length > 3 ? abs.replace(/[\\/]+$/, '') : abs;
  return platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID (02 §3): 10 ký tự thời gian + 16 ký tự ngẫu nhiên. */
export function newUlid(now: number): string {
  let t = now;
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = ULID_ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = randomBytes(16);
  let rand = '';
  for (const b of bytes) rand += ULID_ALPHABET[b % 32];
  return time + rand;
}

export function createProjectStore(db: Db) {
  return {
    get(id: string): ProjectRow | undefined {
      const r = db.prepare(`SELECT ${COLS} FROM projects WHERE id = ?`).get<RawRow>(id);
      return r ? toRow(r) : undefined;
    },
    /** Project còn trong app (chưa gỡ). */
    getActive(id: string): ProjectRow | undefined {
      const p = this.get(id);
      return p && p.meta.removedAt === null ? p : undefined;
    },
    all(): ProjectRow[] {
      return db.prepare(`SELECT ${COLS} FROM projects ORDER BY created_at, rowid`).all<RawRow>().map(toRow);
    },
    active(): ProjectRow[] {
      return this.all().filter((p) => p.meta.removedAt === null);
    },
    findByPath(p: string): ProjectRow | undefined {
      const key = pathKey(p);
      // Đường dẫn trống sẽ thành thư mục đang chạy app, sai kiểu thì ném lỗi: dòng đó không khớp thư mục nào.
      return this.all().find((r) => typeof r.path === 'string' && r.path !== '' && pathKey(r.path) === key);
    },
    insert(row: ProjectRow): void {
      db.prepare('INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, ?, ?, ?, ?)')
        .run(row.id, row.name, row.path, row.createdAt, JSON.stringify(row.meta));
    },
    save(row: ProjectRow): void {
      db.prepare('UPDATE projects SET name = ?, path = ?, settings_json = ? WHERE id = ?')
        .run(row.name, row.path, JSON.stringify(row.meta), row.id);
    },
    /**
     * Đọc lại dòng rồi chỉ ghi các khoá meta `fn` trả về. Bên gọi chạy trong transaction của mình, sau bước async
     * (fetch, đọc git): thay đổi ghi xen giữa (`project.update` đổi cấu hình, gỡ project…) không bị bản cũ ghi đè.
     * Dòng không còn → undefined, không ghi gì.
     */
    patch(id: string, fn: (current: ProjectRow) => Partial<ProjectMeta>): ProjectRow | undefined {
      const current = this.get(id);
      if (!current) return undefined;
      const next: ProjectRow = { ...current, meta: { ...current.meta, ...fn(current) } };
      this.save(next);
      return next;
    },
    /** Ghi project tương ứng trên trạm, `null` = bỏ ghép (F17 R3). `false` = project không còn trong app, không ghi gì. */
    linkStation(id: string, stationProjectId: string | null): boolean {
      if (!this.getActive(id)) return false;
      this.patch(id, ({ meta }) => ({ settings: { ...meta.settings, board: stationProjectId === null ? null : { stationProjectId } } }));
      return true;
    },
  };
}
export type ProjectStore = ReturnType<typeof createProjectStore>;

/**
 * Badge sức khoẻ (F12 R22) từ dữ liệu đã lưu: tập lệnh đổi sau khi đã tin cậy; `requires` / major lạ và cấu hình local khác
 * bản nhóm theo lần `projects.health` gần nhất (T-12-44); base có thể cũ khi có remote và branch base mà chưa fetch được lần nào hoặc lần
 * fetch gần nhất lỗi (F10 R1c); thiếu danh tính.
 */
export function healthOf(row: ProjectRow): ProjectHealth {
  const m = row.meta;
  return {
    trustRequired: trustOf(row).state === 'needs_retrust',
    requiresUpdate: m.configHealth?.requiresUpdate === true,
    fetchStale: m.remote !== null && m.baseBranch !== null && (m.lastFetchAt === null || m.fetchedBase !== m.baseBranch || m.fetchFailedAt !== null || m.configHealth?.teamRefMissing === true),
    identityMissing: m.identity === null,
    teamConfigDiffers: m.configHealth?.teamConfigDiffers === true,
  };
}

/** Trạng thái tin cậy (F12 R2, R2b): chưa tin cậy lần nào / khớp tập lệnh hiện tại / tập lệnh đã đổi hay không đọc được bản nhóm. */
export function trustOf(row: ProjectRow): Project['trust'] {
  const { trustedCommandsHash: trusted, currentCommandsHash: current, teamUnreadable } = row.meta;
  if (trusted === null) return { state: 'untrusted' };
  return { state: trusted === current && teamUnreadable === null ? 'trusted' : 'needs_retrust' };
}

export function toProject(row: ProjectRow): Project {
  const m = row.meta;
  return fitProject({
    id: row.id,
    name: row.name,
    path: row.path,
    createdAt: row.createdAt,
    remote: m.remote,
    baseBranch: m.baseBranch,
    lastFetchAt: m.lastFetchAt,
    identity: m.identity,
    trust: trustOf(row),
    health: healthOf(row),
    settings: structuredClone(m.settings),
    ...(m.suggestedBase !== null && m.suggestedBase !== m.baseBranch ? { suggestedBase: m.suggestedBase } : {}),
    ...(m.baseUnconfirmed ? { baseUnconfirmed: true } : {}),
    ...originAsk(m),
  });
}

/** Trả ra màn hình được. Dòng vẫn sai khuôn sau khi đã sửa bản trả ra (`id` hay đường dẫn bị sửa tay) thì để riêng nó ra ngoài. */
export const isUsable = (row: ProjectRow): boolean => ProjectSchema.safeParse(toProject(row)).success;

/**
 * Meta sau khi đổi base. Không đặt lại `lastFetchAt`: `configRef` dùng nó để chọn `origin/<base>` (tập lệnh tin cậy, cấu
 * hình), đặt lại thì project đã tin cậy thành "cần tin cậy lại" tới khi fetch. Base mới chưa fetch được biết qua
 * `fetchedBase` (khác `baseBranch`). Người dùng đã chọn branch, kể cả giữ branch đang dùng, thì thôi nhắc (T-12-69).
 */
export function withBaseBranch(meta: ProjectMeta, baseBranch: string | undefined): ProjectMeta {
  if (baseBranch === undefined) return meta;
  return { ...meta, baseBranch, baseUnconfirmed: false, suggestedBase: null };
}

/** Phần meta ghi từ một lần đọc tập lệnh (đăng ký, đọc lại, cổng tạo session). */
export function reviewMeta(r: ProjectTrustReview): Pick<ProjectMeta, 'currentCommands' | 'currentCommandsHash' | 'configSha' | 'currentTeamGuards' | 'teamUnreadable'> {
  return { currentCommands: r.commands, currentCommandsHash: r.commandsHash, configSha: r.configSha, currentTeamGuards: r.teamGuards, teamUnreadable: r.teamUnreadable };
}

/** Phần project mà `service-config` cần để đọc ràng buộc nhóm. */
export function teamRefOf(row: Pick<ProjectRow, 'path' | 'meta'>): TeamProjectRef {
  const { remote, baseBranch, lastFetchAt, fetchedBase } = row.meta;
  return { path: row.path, remote, baseBranch, lastFetchAt, fetchedBase };
}
