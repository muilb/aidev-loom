// Đọc, ghi dòng `claims`: máy nào đang giữ thẻ và tiến độ nó báo (F17 R15, R18, R26). DB tự chặn mã giữ còn hiệu lực thứ hai của một
// thẻ (`claims_one_active`, INV-24).
import type { Db } from '@aidev/adapter-store';
import type { BoardCard, Card, ClaimView } from '@aidev/contracts';
import { readCard, readProjectCards } from './cards.ts';

/** Máy không nối và không gửi gì quá chừng này thì coi là mất liên lạc (R26). */
const LOST_AFTER_MS = 30 * 60 * 1000;

export type ClaimProgress = Pick<ClaimView, 'step' | 'waitingApproval' | 'branch' | 'commit' | 'checks'>;
export type Claim = Omit<ClaimView, 'lost'> & { cardId: string; token: string };
type ClaimRow = Omit<Claim, 'waitingApproval'> & { waiting: number };

/** Máy giữ thẻ còn liên lạc nếu nó báo tiến độ, hoặc chỉ cần có nối tới trạm (`devices.last_seen_at`). */
const LAST_SEEN = 'MAX(c.last_seen_at, COALESCE(d.last_seen_at, 0))';
const SELECT_ACTIVE = `SELECT c.card_id AS cardId, c.token, c.member_id AS memberId, c.device_id AS deviceId, c.claimed_at AS claimedAt,
    ${LAST_SEEN} AS lastSeenAt, c.step, c.waiting_approval AS waiting, c.branch, c.commit_sha AS "commit", c.checks
  FROM claims c JOIN devices d ON d.id = c.device_id WHERE c.ended_at IS NULL`;

const toClaim = ({ waiting, ...claim }: ClaimRow): Claim => ({ ...claim, waitingApproval: waiting === 1 });

export function readActiveClaim(db: Db, cardId: string): Claim | undefined {
  const row = db.prepare(`${SELECT_ACTIVE} AND c.card_id = ?`).get<ClaimRow>(cardId);
  return row && toClaim(row);
}

export const isLost = (claim: Claim, now: number): boolean => now - claim.lastSeenAt > LOST_AFTER_MS;

/** Mã giữ của thẻ đang làm vừa chuyển sang "mất liên lạc" hoặc vừa nối lại, kể từ lần gọi trước; mỗi lần chuyển chỉ trả một lần. */
export function takeContactChanges(db: Db, now: number): (Claim & { lost: boolean })[] {
  const rows = db.prepare(`${SELECT_ACTIVE} AND c.card_id IN (SELECT id FROM cards WHERE state = 'doing') AND c.lost_told <> (? - ${LAST_SEEN} > ?)`)
    .all<ClaimRow>(now, LOST_AFTER_MS);
  return rows.map((row) => {
    const claim = toClaim(row);
    const lost = isLost(claim, now);
    db.prepare('UPDATE claims SET lost_told = ? WHERE token = ?').run(lost ? 1 : 0, claim.token);
    return { ...claim, lost };
  });
}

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
function toBoardCard(card: Card, claim: Claim | undefined, now: number): BoardCard {
  if (!claim) return { card, claim: null };
  const { token: _token, cardId: _cardId, ...view } = claim;
  return { card, claim: { ...view, lost: card.state === 'doing' && isLost(claim, now) } };
}

export function readBoardCard(db: Db, cardId: string, now: number): BoardCard | undefined {
  const card = readCard(db, cardId);
  return card && toBoardCard(card, readActiveClaim(db, cardId), now);
}

export function readBoardCards(db: Db, projectId: string, now: number): BoardCard[] {
  const claims = new Map(db.prepare(SELECT_ACTIVE).all<ClaimRow>().map((row) => [row.cardId, toClaim(row)]));
  return readProjectCards(db, projectId).map((card) => toBoardCard(card, claims.get(card.id), now));
}
