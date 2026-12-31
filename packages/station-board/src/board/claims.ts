// Một máy giữ thẻ, báo tiến độ, gửi kết quả, trả lại (F17 R15, R18 tới R20, R26, R27) và review (R21, R22).
import { CARD_LIMITS, STATION_LIMITS, type Card, type StationCommandInput } from '@aidev/contracts';
import { appendChange, insertComment, lastSeq, staleCommentExists } from '../store/changes.ts';
import { type Claim, type ClaimProgress, insertClaim, isLost, readActiveClaim, writeProgress } from '../store/claims.ts';
import { newId } from '../store/ids.ts';
import { readOpenSprint } from '../store/sprints.ts';
import {
  type CommandContext, type CommandResult, type HandlerResult, StationRefusal, moveCard, requireCard, requireCardAt, saveCard,
} from './context.ts';

/** `card.release` và `card.review` đều đưa thẻ về "Sẵn sàng" từ hai trạng thái khác nhau, nên mỗi lệnh phải tự chặn trạng thái của lệnh kia. */
function requireState(card: Card, state: Card['state']): void {
  if (card.state !== state) throw new StationRefusal({ code: 'move_refused', refusal: 'not_allowed' });
}

export function claimCard(ctx: CommandContext, { cardId, expectedRev }: StationCommandInput<'card.claim'>): CommandResult {
  // Trước cả số bản: máy xin sau luôn mang số bản cũ, nhưng điều nó cần biết là đã có máy giữ (AC-17-04).
  if (readActiveClaim(ctx.db, cardId)) throw new StationRefusal({ code: 'move_refused', refusal: 'claimed' });
  const card = requireCardAt(ctx, cardId, expectedRev);
  // Trạm không biết việc nhận: app đã so nội dung của đúng số bản này (INV-22).
  const facts = { accepted: true, claimFree: true, hasOpenSprint: readOpenSprint(ctx.db, card.projectId) !== undefined };
  const moved = moveCard(ctx, card, 'doing', facts, { action: 'card.claim' });
  const claimToken = newId(ctx.now);
  insertClaim(ctx.db, { token: claimToken, cardId, ...ctx.author }, ctx.now);
  return { ...moved, claimToken };
}

/** Mã giữ còn hiệu lực và do đúng máy này giữ. */
function heldClaim(ctx: CommandContext, cardId: string, token: string): Claim | undefined {
  const claim = readActiveClaim(ctx.db, cardId);
  return claim?.token === token && claim.deviceId === ctx.author.deviceId ? claim : undefined;
}

/**
 * Kết quả gửi bằng mã giữ cũ: ghi thành bình luận, không đụng tới thẻ (R27). Chữ chỉ gồm dữ liệu máy gửi, vì trạm không biết người
 * đọc dùng ngôn ngữ nào. Hàng chờ của app có thể gửi cùng một kết quả nhiều lần, nên chữ đã ghi rồi thì không ghi thêm.
 */
function refuseStale(ctx: CommandContext, cardId: string, result: readonly (string | null)[]): HandlerResult {
  const card = requireCard(ctx, cardId);
  const text = result.filter((line) => line !== null).join('\n').slice(0, STATION_LIMITS.comment);
  const { memberId } = ctx.author;
  if (text !== '' && !staleCommentExists(ctx.db, { cardId, memberId, text })) {
    insertComment(ctx.db, { id: newId(ctx.now), cardId, memberId, at: ctx.now, text }, true);
    appendChange(ctx.db, ctx.author, ctx.now, { kind: 'comment', projectId: card.projectId, cardId, action: 'card.comment' });
  }
  return { refused: { code: 'claim_expired' } };
}

const PROGRESS_FIELDS = ['step', 'waitingApproval', 'branch', 'commit', 'checks'] as const;

export function reportProgress(ctx: CommandContext, { cardId, claimToken, blocked, ...progress }: StationCommandInput<'card.progress'>): HandlerResult {
  const claim = heldClaim(ctx, cardId, claimToken);
  if (!claim) return refuseStale(ctx, cardId, [progress.branch, progress.commit, blocked]);
  const card = requireCard(ctx, cardId);
  writeProgress(ctx.db, claimToken, progress satisfies ClaimProgress, ctx.now);
  const fields: string[] = PROGRESS_FIELDS.filter((k) => progress[k] !== claim[k]);
  // Số bản chỉ tăng khi cờ "bị chặn" đổi: báo tiến độ không được làm hỏng lần sửa thẻ của người khác (R28).
  if (blocked !== (card.blocked?.reason ?? null)) {
    const patch = { blocked: blocked === null ? null : { reason: blocked } };
    return saveCard(ctx, card, patch, { action: 'card.progress', fields: [...fields, 'blocked'], ...(blocked === null ? {} : { reason: blocked }) });
  }
  if (fields.length === 0) return { seq: lastSeq(ctx.db, card.projectId), card };
  return { seq: appendChange(ctx.db, ctx.author, ctx.now, { kind: 'card', projectId: card.projectId, cardId, action: 'card.progress', fields }), card };
}

export function submitCard(ctx: CommandContext, { cardId, claimToken, prUrl, ...result }: StationCommandInput<'card.submit'>): HandlerResult {
  const claim = heldClaim(ctx, cardId, claimToken);
  if (!claim) return refuseStale(ctx, cardId, [prUrl, result.branch, result.commit]);
  writeProgress(ctx.db, claimToken, { ...result, step: claim.step, waitingApproval: false }, ctx.now);
  return moveCard(ctx, requireCard(ctx, cardId), 'review', { holdsClaim: true, prUrl }, { action: 'card.submit', patch: { prUrl } });
}

export function releaseCard(ctx: CommandContext, input: StationCommandInput<'card.release'>): HandlerResult {
  const { cardId, reason } = input;
  if ('claimToken' in input && !heldClaim(ctx, cardId, input.claimToken)) return refuseStale(ctx, cardId, [reason]);
  const card = 'claimToken' in input ? requireCard(ctx, cardId) : requireCardAt(ctx, cardId, input.expectedRev);
  requireState(card, 'doing');
  const claim = readActiveClaim(ctx.db, cardId);
  return moveCard(ctx, card, 'ready', { reason, lostContact: claim === undefined || isLost(claim, ctx.now) }, { action: 'card.release', reason });
}

export function reviewCard(ctx: CommandContext, { cardId, expectedRev, rework }: StationCommandInput<'card.review'>): CommandResult {
  const card = requireCardAt(ctx, cardId, expectedRev);
  requireState(card, 'review');
  if (rework === null) return moveCard(ctx, card, 'done', { confirmed: true }, { action: 'card.review' });
  if (card.prUrl === null) throw new StationRefusal({ code: 'move_refused', refusal: 'pr_required' });
  if (card.rework.length >= CARD_LIMITS.rework) throw new StationRefusal({ code: 'too_large' });
  const patch = { rework: [...card.rework, { reason: rework, prUrl: card.prUrl }] };
  return moveCard(ctx, card, 'ready', { reason: rework }, { action: 'card.review', patch, reason: rework });
}
