// `data.cleanupPreview` (F13 R9, F12 R14b, T-13-10; AC-12-34 phần xem trước): quét xem dọn được gì, không đổi gì trên đĩa
// hay trong DB. Ba loại: nén transcript > 7 ngày, xoá thân transcript > N ngày (khi bật `retention.purgeTranscripts`), xoá
// file phiên SDK của session không chạy tiếp được nữa. Session đã ghim không bao giờ vào danh sách. Các mục của bản xem
// trước giữ trong bộ nhớ theo `planId` để `data.cleanup` (T-13-11) làm đúng các mục đó.
import fs from 'node:fs';
import {
  ApiFailure, apiError, CLEANUP_KINDS, type CleanupKind, type CleanupPlan, DEFAULT_RETENTION_SETTINGS, MAX_PAGE_LIMIT,
  type ProviderSessionFiles, TERMINAL_STATES,
} from '@aidev/contracts';
import { type KernelServices, listTurnFiles, newId, type TurnFile } from '@aidev/kernel';
import { createSettingsStore } from '@aidev/service-settings';
import { yieldLoop } from './verify.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Transcript của session kết thúc quá số ngày này thì nén (R9, cố định). */
export const GZIP_AFTER_DAYS = 7;
/** Bản xem trước hết hạn sau khoảng này. */
export const PLAN_TTL_MS = 10 * 60 * 1000;
/** Số bản xem trước giữ cùng lúc (cửa sổ phụ, CLI); thêm nữa thì bỏ bản cũ nhất. */
export const PLANS_MAX = 3;
/** Đọc thư mục transcript của chừng này session rồi nhường event loop. */
const SESSIONS_PER_YIELD = 20;
/** Trần số lần hỏi thêm cổng của một provider để biết id nào còn file (mỗi lần cổng duyệt cả cây thư mục phiên). */
export const SPLIT_CALLS_MAX = 200;

/** Một tệp lượt sẽ nén / xoá; `bytes` là cỡ lúc xem trước. */
export interface TranscriptItem extends TurnFile {
  kind: 'transcript_gzip' | 'transcript_purge';
  sessionId: string;
  bytes: number;
}

/** Một phiên SDK sẽ xoá qua cổng của provider; `sessionIds` = session aidev đã dùng phiên đó (T-13-11 kiểm lại). */
export interface SdkSessionItem {
  provider: string;
  sdkSessionId: string;
  sessionIds: string[];
}

export interface CleanupItems {
  transcripts: TranscriptItem[];
  sdkSessions: SdkSessionItem[];
}

export interface CleanupPorts {
  /** `<AIDEV_HOME>` (transcript ở `sessions/<id>/transcript/`); vắng → `unsupported`. */
  home?: string | undefined;
  /** Provider theo id; provider không có cổng file phiên thì không có gì để dọn. */
  providers?: { get(id: string): Partial<ProviderSessionFiles> | undefined } | undefined;
  /** Một thư mục / một provider không đọc được → báo ở đây, phần còn lại vẫn quét. */
  onError?: (err: unknown) => void;
}

type Services = Pick<KernelServices, 'db' | 'events' | 'now'>;

const ENDED = `s.state IN (${TERMINAL_STATES.map((s) => `'${s}'`).join(', ')}) AND s.pinned = 0`;
const SESSIONS_SQL = `SELECT s.id, s.ended_at AS endedAt FROM sessions s WHERE s.id > ? AND ${ENDED} AND s.ended_at < ? ORDER BY s.id LIMIT ?`;
const SDK_SQL = `SELECT t.id, t.provider, t.sdk_session_id AS sdk, r.session_id AS sessionId, (${ENDED} AND s.resumable = 0) AS done
  FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id JOIN sessions s ON s.id = r.session_id
  WHERE t.id > ? AND t.sdk_session_id IS NOT NULL ORDER BY t.id LIMIT ?`;

/** Cỡ file thường; thiếu file, symlink, thư mục → null. */
function fileBytes(file: string): number | null {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  return st?.isFile() ? st.size : null;
}

/** Transcript của session đã kết thúc > 7 ngày: quá N ngày và đang bật xoá → `transcript_purge`, còn lại chưa nén → `transcript_gzip`. */
async function scanTranscripts(services: Services, home: string, onError: (err: unknown) => void): Promise<TranscriptItem[]> {
  const now = services.now();
  const { purgeTranscripts } = createSettingsStore(services).get().retention ?? DEFAULT_RETENTION_SETTINGS;
  const purgeBefore = purgeTranscripts.enabled ? now - purgeTranscripts.days * DAY_MS : -Infinity;
  const page = services.db.prepare(SESSIONS_SQL);
  const items: TranscriptItem[] = [];
  let after = '';
  for (let seen = 0; ; ) {
    const rows = page.all<{ id: string; endedAt: number }>(after, now - GZIP_AFTER_DAYS * DAY_MS, MAX_PAGE_LIMIT);
    for (const s of rows) {
      const purge = s.endedAt < purgeBefore;
      try {
        for (const t of listTurnFiles(home, s.id)) {
          const raw = t.file.endsWith('.jsonl');
          if (!purge && !raw) continue; // đã nén
          const bytes = fileBytes(t.file);
          if (bytes === null) continue;
          // Nén dở (còn cả `.jsonl` lẫn `.jsonl.gz`): xoá thân thì xoá cả hai.
          const twin = purge && raw ? (fileBytes(`${t.file}.gz`) ?? 0) : 0;
          items.push({ ...t, kind: purge ? 'transcript_purge' : 'transcript_gzip', sessionId: s.id, bytes: bytes + twin });
        }
      } catch (err) {
        onError(err);
      }
      if (++seen % SESSIONS_PER_YIELD === 0) await yieldLoop();
    }
    if (rows.length < MAX_PAGE_LIMIT) return items;
    after = rows.at(-1)?.id ?? after;
  }
}

/**
 * Phiên SDK do aidev ghi (`agent_turns.sdk_session_id`) mà mọi session dùng nó đều đã kết thúc, không ghim và không chạy
 * tiếp được. Phiên còn một session khác cần tới thì giữ.
 */
async function endedSdkSessions(services: Services): Promise<Map<string, SdkSessionItem[]>> {
  const page = services.db.prepare(SDK_SQL);
  const all = new Map<string, { item: SdkSessionItem; keep: boolean }>();
  let after = '';
  for (;;) {
    const rows = page.all<{ id: string; provider: string; sdk: string; sessionId: string; done: number }>(after, MAX_PAGE_LIMIT);
    for (const r of rows) {
      const key = JSON.stringify([r.provider, r.sdk]);
      const e = all.get(key) ?? { item: { provider: r.provider, sdkSessionId: r.sdk, sessionIds: [] }, keep: false };
      if (!e.item.sessionIds.includes(r.sessionId)) e.item.sessionIds.push(r.sessionId);
      if (r.done !== 1) e.keep = true;
      all.set(key, e);
    }
    if (rows.length < MAX_PAGE_LIMIT) break;
    after = rows.at(-1)?.id ?? after;
    await yieldLoop();
  }
  const byProvider = new Map<string, SdkSessionItem[]>();
  for (const { item, keep } of all.values()) {
    if (keep) continue;
    const list = byProvider.get(item.provider);
    if (list) list.push(item);
    else byProvider.set(item.provider, [item]);
  }
  return byProvider;
}

/**
 * Lọc các phiên còn file. Cổng chỉ trả tổng byte của một danh sách, nên chia đôi nhóm còn byte cho tới từng phiên (nửa sau
 * = tổng trừ nửa đầu). Hết `SPLIT_CALLS_MAX` lần hỏi thì giữ cả nhóm: dung lượng vẫn đúng, số mục có thể tính dư vài
 * phiên không còn file (lúc dọn vào `skipped`).
 */
async function withFiles(items: readonly SdkSessionItem[], sizeOf: ProviderSessionFiles['sessionFilesSize']) {
  const measure = async (list: readonly SdkSessionItem[]): Promise<number> => {
    const { bytes } = await sizeOf(list.map((i) => i.sdkSessionId));
    await yieldLoop();
    return bytes;
  };
  const queue: { list: readonly SdkSessionItem[]; bytes: number }[] = [];
  const add = (list: readonly SdkSessionItem[], bytes: number) => void (bytes > 0 && queue.push({ list, bytes }));
  for (let i = 0; i < items.length; i += MAX_PAGE_LIMIT) {
    const list = items.slice(i, i + MAX_PAGE_LIMIT);
    add(list, await measure(list));
  }
  const total = queue.reduce((n, g) => n + g.bytes, 0);
  const found: SdkSessionItem[] = [];
  let calls = 0;
  for (const { list, bytes } of queue) { // `queue` dài thêm trong lúc duyệt
    if (list.length === 1 || calls >= SPLIT_CALLS_MAX) {
      found.push(...list);
      continue;
    }
    calls += 1;
    const mid = list.length >> 1;
    const first = await measure(list.slice(0, mid));
    add(list.slice(0, mid), first);
    add(list.slice(mid), bytes - first);
  }
  return { found, bytes: total };
}

/** Quét một lượt, trả các mục và số liệu theo loại (đủ ba loại, loại không có gì = 0). Chỉ đọc. */
export async function scanCleanup(services: Services, ports: CleanupPorts): Promise<{ items: CleanupItems; kinds: CleanupPlan['kinds'] }> {
  const { home, providers } = ports;
  if (!home) throw new ApiFailure(apiError('unsupported', 'Engine chưa biết thư mục dữ liệu', { reason: 'not_configured' }));
  const onError = ports.onError ?? (() => {});
  const transcripts = await scanTranscripts(services, home, onError);
  const sdkSessions: SdkSessionItem[] = [];
  let sdkBytes = 0;
  for (const [id, items] of await endedSdkSessions(services)) {
    const p = providers?.get(id);
    if (!p?.sessionFilesSize) continue;
    try {
      const r = await withFiles(items, (ids) => p.sessionFilesSize?.(ids) ?? Promise.resolve({ bytes: 0 }));
      sdkSessions.push(...r.found);
      sdkBytes += r.bytes;
    } catch (err) {
      onError(err);
    }
  }
  const totals = (kind: CleanupKind) => {
    if (kind === 'sdk_session') return { kind, items: sdkSessions.length, bytes: sdkBytes };
    const of = transcripts.filter((t) => t.kind === kind);
    return { kind, items: of.length, bytes: of.reduce((n, t) => n + t.bytes, 0) };
  };
  return { items: { transcripts, sdkSessions }, kinds: CLEANUP_KINDS.map(totals) };
}

export interface CleanupPlans {
  /** Quét và giữ bản xem trước mới. */
  preview(): Promise<CleanupPlan>;
  /** Lấy các mục của bản xem trước, dùng một lần; sai `planId`, đã dùng, hết hạn → `conflict` `plan_expired`. */
  take(planId: string): CleanupItems;
}

/** Kho bản xem trước trong bộ nhớ engine: mỗi bản sống `PLAN_TTL_MS`, tối đa `PLANS_MAX` bản. */
export function createCleanupPlans(services: Services, ports: CleanupPorts): CleanupPlans {
  const plans = new Map<string, { expiresAt: number; items: CleanupItems }>();
  const prune = () => {
    for (const [id, p] of plans) if (p.expiresAt <= services.now()) plans.delete(id);
  };
  return {
    async preview() {
      const { items, kinds } = await scanCleanup(services, ports);
      prune();
      const planId = newId();
      const expiresAt = services.now() + PLAN_TTL_MS;
      plans.set(planId, { expiresAt, items });
      for (const id of [...plans.keys()].slice(0, -PLANS_MAX)) plans.delete(id);
      return { planId, expiresAt, kinds };
    },
    take(planId) {
      prune();
      const p = plans.get(planId);
      if (!p) throw new ApiFailure(apiError('conflict', 'Bản xem trước đã hết hạn, hãy xem lại', { reason: 'plan_expired' }));
      plans.delete(planId);
      return p.items;
    },
  };
}
