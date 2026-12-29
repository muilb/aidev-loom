// Đọc, ghi dòng `claims`: máy nào đang giữ thẻ và tiến độ nó báo (F17 R15, R18, R26). DB tự chặn mã giữ còn hiệu lực thứ hai của một
// thẻ (`claims_one_active`, INV-24).
import type { Db } from '@aidev/adapter-store';
import type { BoardCard, Card, ClaimView } from '@aidev/contracts';
import { readCard } from './cards.ts';

/** Máy không nối và không gửi gì quá chừng này thì coi là mất liên lạc (R26). */
const LOST_AFTER_MS = 30 * 60 * 1000;

export type ClaimProgress = Pick<ClaimView, 'step' | 'waitingApproval' | 'branch' | 'commit' | 'checks'>;
export type Claim = Omit<ClaimView, 'lost'> & { token: string };
type ClaimRow = Omit<Claim, 'waitingApproval'> & { waiting: number };

/** Máy giữ thẻ còn liên lạc nếu nó báo tiến độ, hoặc chỉ cần có nối tới trạm (`devices.last_seen_at`). */
const SELECT_ACTIVE = `SELECT c.token, c.member_id AS memberId, c.device_id AS deviceId, c.claimed_at AS claimedAt,
    MAX(c.last_seen_at, COALESCE(d.last_seen_at, 0)) AS lastSeenAt, c.step, c.waiting_approval AS waiting, c.branch, c.commit_sha AS "commit", c.checks
  FROM claims c JOIN devices d ON d.id = c.device_id WHERE c.card_id = ? AND c.ended_at IS NULL`;

export function readActiveClaim(db: Db, cardId: string): Claim | undefined {
  const row = db.prepare(SELECT_ACTIVE).get<ClaimRow>(cardId);
  if (!row) return undefined;
  const { waiting, ...claim } = row;
  return { ...claim, waitingApproval: waiting === 1 };
}

export const isLost = (claim: Claim, now: number): boolean => now - claim.lastSeenAt > LOST_AFTER_MS;

export function insertClaim(db: Db, c: { token: string; cardId: string; memberId: string; deviceId: string }, at: number): void {
  db.prepare('INSERT INTO claims (token, card_id, member_id, device_id, claimed_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(c.token, c.cardId, c.memberId, c.deviceId, at, at);
}

export function writeProgress(db: Db, token: string, p: ClaimProgress, at: number): void {
  db.prepare('UPDATE claims SET last_seen_at = ?, step = ?, waiting_approval = ?, branch = ?, commit_sha = ?, checks = ? WHERE token = ?')
    .run(at, p.step, p.waitingApproval ? 1 : 0, p.branch, p.commit, p.checks, token);
}

/** Mã giữ hết hiệu lực; từ đây kết quả gửi bằng mã đó chỉ thành bình luận (R27). */
export function endClaim(db: Db, cardId: string, at: number): void {
  db.prepare('UPDATE claims SET ended_at = ? WHERE card_id = ? AND ended_at IS NULL').run(at, cardId);
}

/** Thẻ kèm máy đang giữ, để trả cho app. Không có mã giữ. Thẻ chờ review không còn máy nào phải làm, nên không tính mất liên lạc. */
export function readBoardCard(db: Db, cardId: string, now: number): BoardCard | undefined {
  const card: Card | undefined = readCard(db, cardId);
  const claim = readActiveClaim(db, cardId);
  if (!card || !claim) return card && { card, claim: null };
  const { token: _token, ...view } = claim;
  return { card, claim: { ...view, lost: card.state === 'doing' && isLost(claim, now) } };
}
