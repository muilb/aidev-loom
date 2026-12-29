// `MemoryService.select` (F15 R14, R22, R27, R29, R31, R54; T-15-10): cổng `ctx.memory` của một step run. Đọc cấu hình và
// phiên bản nguồn đã chốt trong snapshot (T-15-09), mở index đúng các phiên bản đó (T-15-05), chạy chiến lược `active`
// rồi `Packer` (T-15-08), chạy các chiến lược `shadow` (chỉ ghi `memory_usage`), ghi nhớ khối theo `(session, bước, tập unit)`.
// Resume (cùng step run, hay step run mới nối tiếp bước bị ngắt, T-15-23) → trả lại đúng khối đã lưu, không chọn lại (R54, INV-04).
// Chat không nhận memory ở Phase 2 (Q1-F15-2): cổng chỉ nối cho step run, và bước agent quyết định có gọi hay không.
import { createHash, randomUUID } from 'node:crypto';
import {
  memoryCapTokens, type MemoryConfig, type MemoryGateway, type MemoryLevel, type MemoryLoadRef, type MemorySelectRequest, type MemorySource, type MemoryStrategyId, type MemoryUnit,
  type MemoryUsageRecord, type RetrievalContext, type RetrievalStrategy, type Selection, type SelectionLevel, type StepGatewayAt,
} from '@aidev/contracts';
import { packMemory } from './packer.ts';
import type { MemoryIndexDb } from './index-store.ts';
import type { MemoryIndexes } from './indexes.ts';
import { createNavigateStrategy } from './navigate.ts';
import { createScoreStrategy } from './score.ts';
import { runShadow, type ShadowSkip, shadowUsage } from './shadow.ts';
import { estimateMemoryTokens } from './tokens.ts';
import { retrieveVerified, type VerifyMarker } from './verify.ts';

/** Khe `memoryConfig`: cấu hình đã gộp lúc tạo session (R14, R54). */
export interface MemorySnapshotConfig extends MemoryConfig {
  enabled: boolean;
  /** Commit cấu hình đã đọc (02 §3.9): `select` (T-15-10) nạp lại nguồn ở đúng commit này khi index không còn phiên bản đã chốt. */
  configSha: string;
  /** Holdout (R52) là Phase 3: Phase 2 không chọn session nào chạy không memory. */
  memoryHoldout: false;
  /** `.aidev/memory.yaml` sai hay major chưa hỗ trợ (02 §3.9b): file bị bỏ qua, dùng mặc định; lý do ngắn, không trích nội dung. */
  fileIssue?: string;
}

/** Khối đã chèn của một step run, lưu cạnh session (`sessions/<id>/memory/<stepRunId>`). */
export interface StoredBlock {
  /** null = đã chọn nhưng không có mục nào (R32): resume cũng không chèn. */
  text: string | null;
  hash: string | null;
  stepId: string;
  /** SHA-256 của tập unit đã chọn (đã sắp xếp), khoá ghi nhớ R27. */
  unitsHash: string;
  /** Cấp thực đã chèn của từng unit và unit bị cắt vì trần: vòng dùng lại khối ghi `memory_usage` đúng như khối (R27, R31). */
  placed: { unitId: string; level: SelectionLevel }[];
  cut: string[];
  shadowSkipped: ShadowSkip[];
}

export interface MemoryBlockStore {
  read(sessionId: string, stepRunId: string): StoredBlock | null;
  write(sessionId: string, stepRunId: string, block: StoredBlock): void;
}

export interface MemorySelectDeps {
  db: MemoryIndexDb;
  indexes: MemoryIndexes;
  sources: { team: MemorySource; episodes: MemorySource; personal: MemorySource };
  blocks: MemoryBlockStore;
  now?: () => number;
  newId?: () => string;
  /** Đồng hồ (ms) đo trần 200 ms của shadow; test truyền đồng hồ giả. */
  shadowClock?: () => number;
  /** Nhãn "cần xác minh" ở commit base (R42, T-15-07); vắng = không gắn nhãn. */
  verify?: VerifyMarker;
  onError?: ((err: unknown) => void) | undefined;
}

const NONE = { block: null, blockHash: null } as const;
/** Đường dẫn trong yêu cầu: có `/` hoặc có đuôi file. Không dùng làm lệnh, chỉ để so `paths`. */
const PATH_RE = /(?:^|[\s`'"([])((?:[\w@.-]+\/)+[\w@.-]+|[\w-]+\.[A-Za-z0-9]{1,8})(?=$|[\s`'"),;:\]])/g;
const MAX_REQUEST_FILES = 50;

/** File nhắc tới trong yêu cầu (R23). */
export function requestFiles(request: string): string[] {
  const out = new Set<string>();
  for (const m of request.matchAll(PATH_RE)) {
    const p = (m[1] ?? '').replace(/^\.\//, '').replace(/[.]+$/, '');
    // Mẫu không bắt đầu bằng `/` (đường dẫn tuyệt đối bị bỏ); số phiên bản `1.2.3` không khớp vì lookahead.
    if (p !== '' && !p.includes('..')) out.add(p);
    if (out.size >= MAX_REQUEST_FILES) break;
  }
  return [...out].sort();
}

const SESSION_SQL = `SELECT s.project_id AS projectId, s.title, s.request, p.path AS root,
    json_extract(w.workflow_json, '$.workflow.id') AS workflowId, w.memory_config_json AS config, w.memory_versions_json AS versions
  FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot LEFT JOIN projects p ON p.id = s.project_id WHERE s.id = ?`;
const FILES_SQL = `SELECT DISTINCT j.value AS path FROM step_runs r, json_each(CASE WHEN json_valid(r.output_json) THEN r.output_json ELSE '{}' END, '$.filesChanged') j
  WHERE r.session_id = ? AND j.type = 'text' ORDER BY path LIMIT 500`;
const FINDINGS_SQL = `SELECT message, file FROM findings WHERE session_id = ? AND state IN ('open', 'reopened') ORDER BY id LIMIT 100`;
const SIBLINGS_SQL = `SELECT id FROM step_runs WHERE session_id = ? AND step_id = ? AND id <> ? ORDER BY rowid DESC LIMIT 50`;
/** Step run mà step run này chạy tiếp: `session.resume` mở step run mới cho bước dở (02 §2.3). */
const RESUMED_SQL = `SELECT cause_step_run_id AS id FROM step_runs WHERE id = ? AND cause IN ('resume', 'retry_transient')`;
const INJECTED_SQL = `SELECT id FROM memory_usage WHERE step_run_id = ? AND kind = 'injected' AND mode = 'active' ORDER BY rowid`;
const COPY_SQL = `INSERT INTO memory_usage (id, step_run_id, scope, tier, unit_id, kind, strategy, mode, level, score, signals_json, reason, tokens_est, bytes_read, decision_id, created_at)
  SELECT ?, ?, scope, tier, unit_id, kind, strategy, mode, level, score, signals_json, reason, tokens_est, bytes_read, decision_id, ? FROM memory_usage WHERE id = ?`;
const USAGE_SQL = `INSERT INTO memory_usage (id, step_run_id, scope, tier, unit_id, kind, strategy, mode, level, score, signals_json, reason, tokens_est, bytes_read, decision_id, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

interface SessionRow {
  projectId: string | null;
  title: string;
  request: string | null;
  root: string | null;
  workflowId: string | null;
  config: string | null;
  versions: string | null;
}

const json = <T>(s: string | null): T | null => {
  if (s === null) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};

/** Chiến lược built-in theo `id` (R14): thêm chiến lược = code + ADR. */
export function strategy(id: MemoryStrategyId, units: (id: string) => MemoryUnit | undefined): RetrievalStrategy | null {
  if (id === 'score@1') return createScoreStrategy(units);
  if (id === 'navigate@1') return createNavigateStrategy(units);
  return null;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const unitsHash = (sel: Selection): string => sha(JSON.stringify([...new Set(sel.items.map((i) => i.unitId))].sort()));

/**
 * Bước dở chạy tiếp ở step run mới (R54): đúng khối của lần chạy trước, kể cả "không có mục nào", và ghi lại phần đã chèn cho step run
 * này. Lần chạy trước dừng trước khi chọn xong thì nhìn tiếp lần trước nó; không lần nào có → null (chọn như lần đầu).
 */
function createCarry(deps: MemorySelectDeps, now: () => number, newId: () => string): (at: StepGatewayAt) => StoredBlock | null {
  const resumed = deps.db.prepare(RESUMED_SQL);
  const injected = deps.db.prepare(INJECTED_SQL);
  const copy = deps.db.prepare(COPY_SQL);
  const before = (id: string) => resumed.get<{ id: string | null }>(id)?.id;
  return (at) => {
    for (let from = before(at.stepRunId); from; from = before(from)) {
      const source = from;
      const block = deps.blocks.read(at.sessionId, source);
      if (!block) continue;
      const t = now();
      deps.db.tx(() => {
        for (const r of injected.all<{ id: string }>(source)) copy.run(newId(), at.stepRunId, t, r.id);
        deps.blocks.write(at.sessionId, at.stepRunId, { ...block, shadowSkipped: [] });
      });
      return block;
    }
    return null;
  };
}

/** Cổng `ctx.memory` cho từng step run (engine-host gắn vào `StepContext`). */
export function createMemoryGateway(deps: MemorySelectDeps): (at: StepGatewayAt) => MemoryGateway {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  const session = deps.db.prepare(SESSION_SQL);
  const files = deps.db.prepare(FILES_SQL);
  const findings = deps.db.prepare(FINDINGS_SQL);
  const siblings = deps.db.prepare(SIBLINGS_SQL);
  const insert = deps.db.prepare(USAGE_SQL);
  const carry = createCarry(deps, now, newId);

  /** `memory_usage` và file khối cùng thành hay cùng hỏng: ghi file lỗi thì transaction lùi lại, lần gọi sau chọn lại từ đầu. */
  const save = (at: StepGatewayAt, block: StoredBlock, rows: MemoryUsageRecord[]) => {
    const t = now();
    deps.db.tx(() => {
      for (const r of rows) {
        insert.run(newId(), at.stepRunId, r.scope, r.tier, r.unitId, r.kind, r.strategy, r.mode, r.level, r.score, JSON.stringify(r.signals), r.reason, r.tokensEst, r.bytesRead, r.decisionId, t);
      }
      deps.blocks.write(at.sessionId, at.stepRunId, block);
    });
  };

  async function select(at: StepGatewayAt, req: MemorySelectRequest): Promise<{ block: string | null; blockHash: string | null }> {
    // Resume (hay gọi lại) cùng step run: đúng khối đã lưu, không chọn lại, không ghi thêm `memory_usage`.
    const stored = deps.blocks.read(at.sessionId, at.stepRunId) ?? carry(at);
    if (stored) return { block: stored.text, blockHash: stored.hash };
    if (req.config === 'off') return NONE;
    const s = session.get<SessionRow>(at.sessionId);
    const config = json<MemorySnapshotConfig>(s?.config ?? null);
    const versions = json<Record<string, string>>(s?.versions ?? null);
    if (!s || s.projectId === null || s.root === null || !config || !config.enabled || !versions) return NONE;

    const level: MemoryLevel = req.config?.level ?? config.level;
    const ctx: RetrievalContext = {
      projectId: s.projectId, request: s.request ?? '', sessionTitle: s.title, stepId: req.stepId, role: req.role, workflowId: s.workflowId ?? '',
      diffFiles: files.all<{ path: string }>(at.sessionId).map((r) => r.path), requestFiles: requestFiles(s.request ?? ''),
      findings: findings.all<{ message: string; file: string | null }>(at.sessionId).map((f) => ({ title: f.message, files: f.file ? [f.file] : [] })), level,
    };
    const ref: MemoryLoadRef = { projectId: s.projectId, root: s.root, configSha: config.configSha };
    const enabled = [deps.sources.team, ...(config.sources.episodes ? [deps.sources.episodes] : []), deps.sources.personal].filter((x) => x.id in versions);
    const cap = memoryCapTokens(level, req.model.capabilities.contextTokens);

    return deps.indexes.open({ ref, sources: enabled, versions }, async (view) => {
      const active = strategy(config.retrieval.active, view.unit);
      if (!active) throw new Error(`memory: chiến lược ${config.retrieval.active} không có`);
      const verify = deps.verify;
      const { selection, units: marked } = verify
        ? await retrieveVerified((u) => strategy(config.retrieval.active, u) ?? active, view.unit, (us) => verify(ref, us), ctx, view.indexes, cap)
        : { selection: active.retrieve(ctx, view.indexes, cap), units: view.unit };
      const key = unitsHash(selection);
      const shadow = runShadow(config.retrieval.shadow.flatMap((id) => strategy(id, view.unit) ?? []), ctx, view.indexes, cap, deps.shadowClock);
      const shadowRows = shadow.runs.flatMap((r) => shadowUsage(r, view.unit, (id, lv) => tokensOf(view.unit(id), lv)));
      if (shadow.skipped.length > 0) deps.onError?.(new Error(`memory: shadow_skipped ${shadow.skipped.map((x) => `${x.strategy} (${x.reason})`).join(', ')}`));

      // R27: vòng sửa sau của cùng bước, cùng tập unit → dùng lại đúng từng byte, không đóng khối lại.
      const again = siblings.all<{ id: string }>(at.sessionId, req.stepId, at.stepRunId).map((r) => deps.blocks.read(at.sessionId, r.id)).find((b) => b?.unitsHash === key);
      // Index không giữ thân: khối và `tokens_est` của cấp toàn văn đều cần thân lấy từ nguồn, cả khi dùng lại khối cũ (T-15-25).
      const bodies = level === 'deep' ? await bodiesOf(enabled, ref, selection) : new Map<string, string>();
      const lookup = (id: string) => {
        const u = marked(id);
        return u && bodies.has(id) ? { ...u, body: bodies.get(id) } : u;
      };
      let block: StoredBlock;
      let activeRows: MemoryUsageRecord[];
      if (again) {
        block = { ...again, shadowSkipped: shadow.skipped };
        activeRows = usageRows(selection, config.retrieval.active, lookup, { placed: again.placed, cut: new Set(again.cut) });
      } else {
        const packed = packMemory(selection, lookup, cap, level);
        block = { text: packed.text, hash: packed.hash, stepId: req.stepId, unitsHash: key, placed: packed.placed, cut: packed.cut, shadowSkipped: shadow.skipped };
        activeRows = usageRows(selection, config.retrieval.active, lookup, { placed: packed.placed, cut: new Set(packed.cut) });
      }
      save(at, block, [...activeRows, ...shadowRows]);
      return { block: block.text, blockHash: block.hash };
    });
  }

  return (at) => ({ select: (req) => select(at, req) });
}

/** Token ước lượng của một unit ở cấp chèn (cùng bộ đếm với `Packer`); mục toàn văn có cả dòng tóm tắt lẫn thân trong khối. */
function tokensOf(u: MemoryUnit | undefined, level: string): number {
  if (!u) return 0;
  const line = `- [${u.id}] (${u.kind}) ${u.summary || u.title}\n`;
  return estimateMemoryTokens(level === 'full' ? `${line}### [${u.id}]\n${u.body ?? ''}\n` : line);
}

/** Thân đầy đủ cho cấp toàn văn (mức `deep`): index không giữ thân, lấy từ nguồn (nguồn `team` có cache theo tree hash). */
export async function bodiesOf(sources: readonly MemorySource[], ref: MemoryLoadRef, sel: Selection): Promise<Map<string, string>> {
  const want = new Set(sel.items.map((i) => i.unitId));
  const out = new Map<string, string>();
  for (const s of sources) for (const u of await s.load(ref)) if (want.has(u.id) && u.body) out.set(u.id, u.body);
  return out;
}

/**
 * Dòng `memory_usage` của chiến lược `active` (R31): unit đã chèn theo cấp thực của nó (khối mới, hay khối dùng lại của vòng
 * trước); unit bị cắt vì trần `reason: budget`; unit không có dòng theo luật cấp (episode thứ 4) không ghi.
 */
export function usageRows(sel: Selection, id: MemoryStrategyId, units: (id: string) => MemoryUnit | undefined, packed: { placed: readonly { unitId: string; level: string }[]; cut: Set<string> }): MemoryUsageRecord[] {
  const levels = new Map<string, string>();
  for (const p of packed.placed) if (!levels.has(p.unitId) || p.level === 'full') levels.set(p.unitId, p.level);
  const out: MemoryUsageRecord[] = [];
  for (const it of sel.items) {
    const u = units(it.unitId);
    if (!u) continue;
    const cut = packed.cut.has(it.unitId);
    if (!cut && !levels.has(it.unitId)) continue;
    const level = (levels.get(it.unitId) ?? it.level) as MemoryUsageRecord['level'] & string;
    out.push({
      kind: 'injected', unitId: it.unitId, scope: u.scope, tier: u.tier, tokensEst: cut ? 0 : tokensOf(u, level), decisionId: null, strategy: id, mode: 'active',
      level, score: it.score, signals: it.signals, reason: cut ? 'budget' : it.reason, bytesRead: null,
    });
  }
  return out;
}
