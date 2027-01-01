// `data.cleanupPreview` (F13 R9, F12 R14b, T-13-10; AC-12-34 phần xem trước): quét xem dọn được gì, không đổi gì trên đĩa
// hay trong DB. Bốn loại: nén transcript > 7 ngày, xoá thân transcript > N ngày (khi bật `retention.purgeTranscripts`), xoá
// file phiên SDK, xoá đính kèm của session (F18 R19). Session đã ghim và session `failed` còn chạy tiếp được không bao giờ vào danh sách (Owner chốt 2026-12-24).
// Các mục của bản xem trước giữ trong bộ nhớ theo `planId` để `data.cleanup` (`cleanup.ts`, T-13-11) làm đúng các mục đó.
import fs from 'node:fs';
import path from 'node:path';
import {
  ApiFailure, apiError, ATTACHMENT_KEEP_DAYS, CHAT_WORKFLOW_ID, CLEANUP_KINDS, type CleanupKind, type CleanupPlan, DEFAULT_RETENTION_SETTINGS, MAX_PAGE_LIMIT,
  type ProviderSessionFiles, TERMINAL_STATES,
} from '@aidev/contracts';
import { type KernelServices, listTurnFiles, newId, transcriptDir, type TurnFile } from '@aidev/kernel';
import { yieldLoop } from '@aidev/service-audit';
import { createSettingsStore } from '@aidev/service-settings';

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

/** Một tệp lượt sẽ nén / xoá; `bytes`, `mtimeMs` là số đo lúc xem trước (khác đi → mục đã đổi, lúc dọn bỏ qua). */
export interface TranscriptItem extends TurnFile, TurnStat {
  kind: 'transcript_gzip' | 'transcript_purge';
  sessionId: string;
}

export interface TurnStat {
  bytes: number;
  mtimeMs: number;
}

/** Một phiên SDK sẽ xoá qua cổng của provider; `sessionIds` = session aidev đã dùng phiên đó (T-13-11 kiểm lại). */
export interface SdkSessionItem {
  provider: string;
  sdkSessionId: string;
  sessionIds: string[];
}

/** Đính kèm của cả một session (F18 R19). */
export interface AttachmentsItem {
  sessionId: string;
  bytes: number;
}

export interface CleanupItems {
  attachments: AttachmentsItem[];
  transcripts: TranscriptItem[];
  sdkSessions: SdkSessionItem[];
}

export interface CleanupPorts {
  /** `<AIDEV_HOME>` (transcript ở `sessions/<id>/transcript/`); vắng → `unsupported`. */
  home?: string | undefined;
  /** Provider theo id; provider không có cổng file phiên thì không có gì để dọn. */
  providers?: { get(id: string): Partial<ProviderSessionFiles> | undefined } | undefined;
  /** File đính kèm (`service-attachments`): `clean` xoá hết của một session, chưa xoá hết thì ném lỗi. Vắng → không có gì để dọn. */
  attachments?: { kept(): AttachmentsItem[]; clean(sessionId: string): void } | undefined;
  /** Thân transcript của session vừa bị xoá: dịch vụ khác xoá phần dữ liệu của nó (F10 plan P4.3). Có thể gọi nhiều lần cho một session. */
  forget?: ((sessionId: string) => void) | undefined;
  /** Một thư mục / một provider không đọc được → báo ở đây, phần còn lại vẫn quét. */
  onError?: (err: unknown) => void;
}

export type CleanupServices = Pick<KernelServices, 'db' | 'events' | 'now'>;

/** Điều kiện chung cho cả ba loại (R9): session (bảng `s`) đã kết thúc, không ghim, không còn chạy tiếp được. */
export const DONE_SQL = `(s.state IN (${TERMINAL_STATES.map((s) => `'${s}'`).join(', ')}) AND s.pinned = 0 AND s.resumable = 0)`;
const SESSIONS_SQL = `SELECT s.id, s.ended_at AS endedAt FROM sessions s WHERE s.id > ? AND ${DONE_SQL} AND s.ended_at < ? ORDER BY s.id LIMIT ?`;
const SDK_SQL = `SELECT t.id, t.provider, t.sdk_session_id AS sdk, r.session_id AS sessionId, ${DONE_SQL} AS done
  FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id JOIN sessions s ON s.id = r.session_id
  WHERE t.id > ? AND t.sdk_session_id IS NOT NULL ORDER BY t.id LIMIT ?`;

// Chat: chưa lưu trữ thì giữ, và hạn tính từ lúc lưu trữ.
const ATTACHMENTS_SQL = `SELECT 1 AS n FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot
  WHERE s.id = ? AND ${DONE_SQL} AND s.ended_at < ? AND (json_extract(w.workflow_json, '$.workflow.id') IS NOT ? OR (s.archived = 1 AND s.archived_at < ?))`;

/** Session đến hạn dọn đính kèm theo cài đặt lúc này. */
export function attachmentsDue(services: CleanupServices): (sessionId: string) => boolean {
  const { days } = createSettingsStore(services).get().retention?.attachments ?? { days: ATTACHMENT_KEEP_DAYS.default };
  const before = services.now() - days * DAY_MS;
  return (id) => services.db.prepare(ATTACHMENTS_SQL).get(id, before, CHAT_WORKFLOW_ID, before) !== undefined;
}

/** File thường; thiếu file, symlink, thư mục → null. */
export function regularFile(file: string): fs.Stats | null {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  return st?.isFile() ? st : null;
}

/** Đo một tệp lượt, null khi không còn là file thường. Nén dở (còn cả `.jsonl` lẫn `.jsonl.gz`): xoá thân thì xoá cả hai. */
export function turnStat(kind: TranscriptItem['kind'], file: string): TurnStat | null {
  const st = regularFile(file);
  if (!st) return null;
  const twin = kind === 'transcript_purge' && file.endsWith('.jsonl') ? (regularFile(`${file}.gz`)?.size ?? 0) : 0;
  return { bytes: st.size + twin, mtimeMs: st.mtimeMs };
}

const samePath = (a: string, b: string): boolean => (process.platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase());

/** Thư mục transcript nằm thật trong `home`: không cấp nào dưới `home` là symlink / junction trỏ đi chỗ khác. */
export function ownTranscriptDir(home: string, sessionId: string): boolean {
  try {
    const dir = transcriptDir(fs.realpathSync.native(home), sessionId);
    return path.basename(sessionId) === sessionId && samePath(fs.realpathSync.native(dir), dir);
  } catch {
    return false; // không có thư mục
  }
}

/** Loại dọn transcript theo tuổi và cài đặt lúc này: quá N ngày và đang bật xoá → xoá thân, quá 7 ngày → nén, còn lại → null. */
export function transcriptRule(services: CleanupServices): (endedAt: number) => TranscriptItem['kind'] | null {
  const now = services.now();
  const { purgeTranscripts } = createSettingsStore(services).get().retention ?? DEFAULT_RETENTION_SETTINGS;
  const purgeBefore = purgeTranscripts.enabled ? now - purgeTranscripts.days * DAY_MS : -Infinity;
  return (endedAt) => (endedAt < purgeBefore ? 'transcript_purge' : endedAt < now - GZIP_AFTER_DAYS * DAY_MS ? 'transcript_gzip' : null);
}

/** Các tệp lượt đến hạn nén / xoá (tệp đã nén chỉ tính khi xoá). */
export async function scanTranscripts(services: CleanupServices, home: string, onError: (err: unknown) => void): Promise<TranscriptItem[]> {
  const before = services.now() - GZIP_AFTER_DAYS * DAY_MS;
  const rule = transcriptRule(services);
  const page = services.db.prepare(SESSIONS_SQL);
  const items: TranscriptItem[] = [];
  let after = '';
  for (let seen = 0; ; ) {
    const rows = page.all<{ id: string; endedAt: number }>(after, before, MAX_PAGE_LIMIT);
    for (const s of rows) {
      const kind = rule(s.endedAt);
      try {
        for (const t of kind && ownTranscriptDir(home, s.id) ? listTurnFiles(home, s.id) : []) {
          if (!kind || (kind === 'transcript_gzip' && t.file.endsWith('.gz'))) continue; // đã nén
          const st = turnStat(kind, t.file);
          if (st) items.push({ ...t, ...st, kind, sessionId: s.id });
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
async function endedSdkSessions(services: CleanupServices): Promise<Map<string, SdkSessionItem[]>> {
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

/** Quét một lượt, trả các mục và số liệu theo loại (đủ các loại, loại không có gì = 0). Chỉ đọc. */
export async function scanCleanup(services: CleanupServices, ports: CleanupPorts): Promise<{ items: CleanupItems; kinds: CleanupPlan['kinds'] }> {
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
  const due = attachmentsDue(services);
  const attachments = (ports.attachments?.kept() ?? []).filter((a) => due(a.sessionId));
  const totals = (kind: CleanupKind) => {
    if (kind === 'sdk_session') return { kind, items: sdkSessions.length, bytes: sdkBytes };
    const of = kind === 'attachments' ? attachments : transcripts.filter((t) => t.kind === kind);
    return { kind, items: of.length, bytes: of.reduce((n, t) => n + t.bytes, 0) };
  };
  return { items: { transcripts, sdkSessions, attachments }, kinds: CLEANUP_KINDS.map(totals) };
}

export interface CleanupPlans {
  /** Quét và giữ bản xem trước mới. */
  preview(): Promise<CleanupPlan>;
  /**
   * Giao các mục của bản xem trước cho `use`, dùng một lần; sai `planId`, đã dùng, hết hạn → `conflict` `plan_expired`.
   * `use` ném (đang có job dọn khác) → bản xem trước còn nguyên, bấm lại được.
   */
  take<T>(planId: string, use: (items: CleanupItems) => T): T;
}

/** Kho bản xem trước trong bộ nhớ engine: mỗi bản sống `PLAN_TTL_MS`, tối đa `PLANS_MAX` bản. */
export function createCleanupPlans(services: CleanupServices, ports: CleanupPorts): CleanupPlans {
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
    take(planId, use) {
      prune();
      const p = plans.get(planId);
      if (!p) throw new ApiFailure(apiError('conflict', 'Bản xem trước đã hết hạn, hãy xem lại', { reason: 'plan_expired' }));
      const out = use(p.items);
      plans.delete(planId);
      return out;
    },
  };
}
