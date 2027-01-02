// Ghi event miền (02 §10.2, F13 R2/R3/R4b, ADR-007): chuỗi hash + HMAC, transaction + outbox (INV-03), neo, khoá.
// Khoá chỉ nhận qua tham số (main gửi qua MessagePort / CLI lấy từ env); kernel không sinh, không ghi khoá ra đâu.
import {
  AUDIT_ANCHOR_EVERY, AuditKeyringSchema, DOMAIN_EVENT_TYPES, EVENT_ACTOR_PATTERN, EVENT_PAYLOAD_MAX_BYTES, GENESIS_HASH,
  type ApiError, apiError, type AuditKeyStatus, type AuditKeyring, type AuditUnavailableReason, auditUnavailableReason, type Db,
  type DbStatement, type DomainEventPayloads, type DomainEventType, type DomainEventView, type EventActor, redactSecrets,
} from '@aidev/contracts';
import type { EventBus } from './bus.ts';
import { canonical, type EventRow, type Keyring, nextChainKey, rotationProof, sealRow, toKeyring } from './chain.ts';
import { createVerifier, type Verifier } from './verify.ts';

export type AuditErrorCode = 'audit_unavailable' | 'audit_key_invalid' | 'event_invalid' | 'payload_too_large';

/**
 * Lỗi ghi event. Thông điệp không bao giờ chứa payload hay khoá.
 * `audit_unavailable` luôn có `reason` (02 §13): không có khoá (`no_safe_storage`) hoặc khoá của chuỗi mất (`active_key_lost`).
 */
export class AuditError extends Error {
  readonly code: AuditErrorCode;
  readonly reason: AuditUnavailableReason | undefined;
  constructor(code: AuditErrorCode, message: string, reason?: AuditUnavailableReason) {
    super(message);
    this.code = code;
    this.reason = reason;
    this.name = 'AuditError';
  }
}

const UNAVAILABLE_MESSAGE: Record<AuditUnavailableReason, string> = {
  no_safe_storage: 'Không có khoá audit: engine không ghi event (F13 R4b)',
  active_key_lost: 'Khoá audit của chuỗi không giải mã được: ngừng ghi event tới khi tạo khoá mới (F13 R4b)',
};

export function auditUnavailable(reason: AuditUnavailableReason): AuditError {
  return new AuditError('audit_unavailable', UNAVAILABLE_MESSAGE[reason], reason);
}

/**
 * Lỗi API cho lỗi ghi event (02 §13): `audit_unavailable` kèm `reason`; lỗi khác của AuditError là lỗi lập trình → null
 * (router trả `internal`). Router của engine-host gọi hàm này cho mọi lỗi handler ném ra.
 */
export function auditApiError(err: unknown): ApiError | null {
  if (!(err instanceof AuditError) || err.code !== 'audit_unavailable' || !err.reason) return null;
  return apiError('audit_unavailable', err.message, { reason: err.reason });
}

/** Event cần ghi; payload gõ theo loại (`DomainEventPayloads`, F13 R1): emitter sai trường lỗi lúc biên dịch. */
export type EventInput<T extends DomainEventType = DomainEventType> = {
  [K in T]: { type: K; actor: EventActor; sessionId?: string | null; payload?: DomainEventPayloads[K] };
}[T];

/** Ghi một event trong transaction đang mở; trả về event (chưa phát — chỉ phát sau commit). */
export type Emit = (event: EventInput) => DomainEventView;

/** Neo hash đầu chuỗi (F13 R3). Engine-host ghi ra `logs/audit-anchors.log`. */
export interface AuditAnchor {
  id: number;
  hash: string;
  ts: number;
}

export interface EventLogOptions {
  db: Db;
  /** `null` = không có khoá (`unavailable`, ADR-007 Quyết định 6/8) → không ghi event. */
  keyring: AuditKeyring | null;
  bus?: EventBus;
  anchor?: (anchor: AuditAnchor) => void;
  now?: () => number;
  onError?: (err: unknown) => void;
}

export interface EventLog {
  /** Trạng thái ghi theo chuỗi + keyring hiện có (F13 R4b). */
  status(): { state: AuditKeyStatus; chainKeyId: string | null };
  /**
   * Ném `AuditError('audit_unavailable', reason)` nếu hiện không ghi được event. Command gọi trước khi làm việc có
   * tác dụng ngoài DB (tạo worktree, spawn agent…) để từ chối sớm; `emit` vẫn tự kiểm lại trong transaction.
   */
  assertWritable(): void;
  /**
   * Chạy `fn` trong một transaction (INV-03): thay đổi trạng thái và event cùng commit hoặc cùng rollback.
   * Event chỉ được phát lên bus sau khi transaction ngoài cùng commit. Gọi lồng → savepoint, dùng chung outbox.
   * Không gọi `transact` bên trong `db.tx` thô (sẽ phát trước khi commit thật).
   */
  transact<T>(fn: (emit: Emit) => T): T;
  /**
   * Nhận keyring mới từ main. Chuỗi đang dùng khoá khác `activeKeyId` và còn vật liệu → ghi `key_rotated`.
   * Khoá của chuỗi đã mất → chỉ ghi `key_reset` khi người dùng đã xác nhận (`confirmReset` = lý do).
   */
  setKeyring(keyring: AuditKeyring | null, opts?: { confirmReset?: string }): AuditKeyStatus;
  /** Ghi neo cuối khi tắt (F13 R3). */
  close(): void;
  /**
   * Bộ xác minh chuỗi (F13 R4) dựng bằng keyring hiện có trong lõi: khoá không ra khỏi lõi. Giữ keyring lúc gọi
   * (keyring đổi sau đó không ảnh hưởng lần kiểm này). Không có keyring → `audit_unavailable` `no_safe_storage`.
   */
  verifier(anchors: readonly Pick<AuditAnchor, 'id' | 'hash'>[]): Verifier;
}

interface Head {
  id: number;
  hash: string;
  keyId: string;
  type: string;
  payloadJson: string;
}

type RowFields = Pick<EventRow, 'ts' | 'sessionId' | 'type' | 'actor' | 'payloadJson'>;

const TYPES = new Set<string>(DOMAIN_EVENT_TYPES);
const KEY_EVENTS = new Set(['key_rotated', 'key_reset']);

const HEAD_SQL =
  'SELECT id, hash, key_id AS keyId, type, payload_json AS payloadJson FROM events ORDER BY id DESC LIMIT 1';
const INSERT_SQL =
  'INSERT INTO events (id, ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

function invalid(message: string): AuditError {
  return new AuditError('event_invalid', message);
}

/** Kiểm event và trả payload JSON chuẩn hoá (F13 R1, R2, AC-13-06). */
export function encodeEvent(e: EventInput): Omit<RowFields, 'ts'> {
  if (!TYPES.has(e.type)) throw invalid(`Loại event không có trong danh sách đóng (F13 R1): ${String(e.type)}`);
  if (typeof e.actor !== 'string' || !EVENT_ACTOR_PATTERN.test(e.actor)) throw invalid('actor không hợp lệ (F13 R2)');
  const sessionId = e.sessionId ?? null;
  if (sessionId !== null && typeof sessionId !== 'string') throw invalid('sessionId phải là chuỗi hoặc null');
  const payload = e.payload ?? {};
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) throw invalid('payload phải là object');
  let payloadJson: string;
  try {
    payloadJson = canonical(payload);
  } catch {
    throw invalid('payload không chuyển được sang JSON');
  }
  const bytes = Buffer.byteLength(payloadJson, 'utf8');
  if (bytes > EVENT_PAYLOAD_MAX_BYTES) {
    throw new AuditError('payload_too_large', `payload ${bytes} byte > ${EVENT_PAYLOAD_MAX_BYTES} (F13 R2): lưu nội dung lớn ở artifact`);
  }
  return { sessionId, type: e.type, actor: e.actor, payloadJson };
}

export function toView(row: EventRow): DomainEventView {
  return {
    id: row.id, ts: row.ts, sessionId: row.sessionId, type: row.type as DomainEventType,
    actor: row.actor as EventActor, payload: JSON.parse(row.payloadJson) as unknown,
  };
}

function parseKeyring(msg: AuditKeyring | null): Keyring | null {
  if (msg === null) return null;
  const parsed = AuditKeyringSchema.safeParse(msg);
  if (!parsed.success) throw new AuditError('audit_key_invalid', 'keyring audit không hợp lệ');
  return toKeyring(parsed.data);
}

class EventLogImpl implements EventLog {
  private ring: Keyring | null;
  private depth = 0;
  private closed = false;
  private readonly outbox: EventRow[] = [];
  private readonly headStmt: DbStatement;
  private readonly insertStmt: DbStatement;
  private readonly now: () => number;

  private readonly opts: EventLogOptions;

  constructor(opts: EventLogOptions) {
    this.opts = opts;
    this.ring = parseKeyring(opts.keyring);
    this.now = opts.now ?? Date.now;
    this.headStmt = opts.db.prepare(HEAD_SQL);
    this.insertStmt = opts.db.prepare(INSERT_SQL);
  }

  status(): { state: AuditKeyStatus; chainKeyId: string | null } {
    if (this.ring === null) return { state: 'no_safe_storage', chainKeyId: null };
    const chainKeyId = this.chainKeyOf(this.readHead(), this.ring);
    return { state: this.ring.keys.get(chainKeyId) ? 'ok' : 'active_key_lost', chainKeyId };
  }

  assertWritable(): void {
    const reason = auditUnavailableReason(this.status().state);
    if (reason) throw auditUnavailable(reason);
  }

  transact<T>(fn: (emit: Emit) => T): T {
    const mark = this.outbox.length;
    this.depth++;
    let result: T;
    try {
      result = this.opts.db.tx(() => fn(this.emit));
    } catch (err) {
      this.outbox.length = mark;
      throw err;
    } finally {
      this.depth--;
    }
    if (this.depth === 0) this.flush();
    return result;
  }

  setKeyring(msg: AuditKeyring | null, o: { confirmReset?: string } = {}): AuditKeyStatus {
    const prev = this.ring;
    const next = parseKeyring(msg);
    this.ring = next;
    // AC-12-42: lý do ghi nguyên văn sau khi bỏ khoảng trắng đầu cuối, trừ khoá bị che (INV-12); chỉ khoảng trắng = chưa xác nhận.
    const reason = redactSecrets(o.confirmReset ?? '').trim() || undefined;
    if (next !== null) this.transact(() => this.applyKeyChange(prev, next, reason));
    return this.status().state;
  }

  verifier(anchors: readonly Pick<AuditAnchor, 'id' | 'hash'>[]): Verifier {
    if (this.ring === null) throw auditUnavailable('no_safe_storage');
    return createVerifier(this.ring, anchors);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const head = this.readHead();
    if (head) this.writeAnchor(head);
  }

  private readonly emit: Emit = (event) => {
    if (this.depth === 0) throw invalid('emit chỉ dùng bên trong transact');
    if (KEY_EVENTS.has(event.type)) throw invalid(`${event.type} chỉ ghi qua setKeyring`);
    const fields = { ...encodeEvent(event), ts: this.now() };
    const ring = this.ring;
    if (ring === null) throw auditUnavailable('no_safe_storage');
    const head = this.readHead();
    const keyId = this.chainKeyOf(head, ring);
    const key = ring.keys.get(keyId);
    if (!key) throw auditUnavailable('active_key_lost');
    return toView(this.insert(fields, keyId, key, head));
  };

  private readHead(): Head | undefined {
    return this.headStmt.get<Head>();
  }

  private chainKeyOf(head: Head | undefined, ring: Keyring): string {
    return head ? nextChainKey(head) : ring.activeKeyId;
  }

  private insert(fields: RowFields, keyId: string, key: Buffer, head: Head | undefined): EventRow {
    const row = sealRow({ ...fields, id: (head?.id ?? 0) + 1, keyId, hashPrev: head?.hash ?? GENESIS_HASH }, key);
    this.insertStmt.run(row.id, row.ts, row.sessionId, row.type, row.actor, row.payloadJson, row.keyId, row.hashPrev, row.hash, row.mac);
    this.outbox.push(row);
    return row;
  }

  /**
   * Ghi `key_rotated` / `key_reset` nếu keyring mới đòi hỏi (ADR-007 Quyết định 4, 6). Chạy trong transaction.
   * Chuỗi rỗng (F13 R3, AC-13-15): khoá cũ = `activeKeyId` của keyring trước; `key_rotated` là event đầu tiên,
   * `hash_prev = 0…0`, `proof` tính trên chính `hash_prev` đó. Chưa có event nào để mất nên không ghi `key_reset`.
   */
  private applyKeyChange(prev: Keyring | null, next: Keyring, confirmReset: string | undefined): void {
    const head = this.readHead();
    const from = head ? nextChainKey(head) : prev?.activeKeyId;
    if (from === undefined) return;
    const to = next.activeKeyId;
    const newKey = next.keys.get(to);
    if (from === to || !newKey) return;
    const oldKey = next.keys.get(from);
    if (oldKey) {
      const proof = rotationProof(newKey, from, to, head?.hash ?? GENESIS_HASH);
      this.keyEvent('key_rotated', { fromKeyId: from, toKeyId: to, proof }, from, oldKey, head);
    } else if (head && confirmReset) {
      this.keyEvent('key_reset', { lostKeyId: from, toKeyId: to, reason: confirmReset }, to, newKey, head);
    }
  }

  private keyEvent(type: 'key_rotated' | 'key_reset', payload: Record<string, unknown>, keyId: string, key: Buffer, head: Head | undefined): void {
    this.insert({ ts: this.now(), sessionId: null, type, actor: 'user', payloadJson: canonical(payload) }, keyId, key, head);
  }

  private flush(): void {
    const rows = this.outbox.splice(0);
    this.opts.bus?.publish(rows.map(toView));
    for (const row of rows) {
      if (row.id % AUDIT_ANCHOR_EVERY === 0) this.writeAnchor(row);
    }
  }

  private writeAnchor(row: Pick<EventRow, 'id' | 'hash'>): void {
    try {
      this.opts.anchor?.({ id: row.id, hash: row.hash, ts: this.now() });
    } catch (err) {
      (this.opts.onError ?? (() => {}))(err);
    }
  }
}

export function createEventLog(opts: EventLogOptions): EventLog {
  return new EventLogImpl(opts);
}
