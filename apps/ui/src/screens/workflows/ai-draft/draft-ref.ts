// Khối workflow nháp trong một chat, và chỗ của nó (F05 R12; T-05-62). Cửa sổ khác chỉ nhận chỗ của khối rồi tự đọc lại từ engine, nên không có
// nội dung nào đi qua main.
import { readWorkflowBlock, type TranscriptEntry, type WorkflowDraftBlock } from '@aidev/contracts';
import type { EngineTransport } from '../../../engine/transport.ts';
import type { AiDraft } from './useDraftReview.ts';

export interface DraftRef {
  sessionId: string;
  stepRunId: string;
  turn: number;
}

/** Khuôn khối cắt khoảng trắng hai đầu; file lưu ra vẫn phải hết dòng ở cuối. */
export const draftOf = ({ yaml, prompts, why, missing, map, added, fit }: WorkflowDraftBlock, { sessionId }: DraftRef): AiDraft => ({ sessionId, yaml: `${yaml.trimEnd()}\n`, prompts, missing, mapping: { map, added, fit }, reasons: new Map(why.map((w) => [w.step, w.reason])) });

/** Main chỉ cho 64 ký tự: từng này là đủ để biết bản đang lưu còn đúng bản đã so hay không. */
const HASH_PART = 16;

/** Phần sau `sessionId` của đích `draft`; main chỉ cho chữ, số, `_`, `-`. `hash`: người dùng nhận bản sửa của bản đang lưu này (AC-05-34). */
export const draftTargetId = ({ stepRunId, turn }: DraftRef, hash?: string): string => `${stepRunId}-${turn}${hash === undefined ? '' : `-${hash.slice(0, HASH_PART)}`}`;

export function parseDraftTarget(id: string): { ref: DraftRef; hash: string | undefined } | null {
  const [, sessionId, stepRunId, turn, hash] = /^([0-9A-Z]{26})-([0-9A-Z]{26})-(\d{1,9})(?:-([0-9a-f]{16}))?$/.exec(id) ?? [];
  return sessionId && stepRunId && turn ? { ref: { sessionId, stepRunId, turn: Number(turn) }, hash } : null;
}

/** Đọc lại khối từ câu trả lời của lượt đó; ném lỗi khi lượt không còn hoặc không có đúng một khối dùng được. */
export async function readDraft(engine: EngineTransport, { sessionId, stepRunId, turn }: DraftRef): Promise<AiDraft> {
  let entries: TranscriptEntry[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: TranscriptEntry[]; nextCursor: string | null } = await engine.call('session.transcript', { sessionId, stepRunId, limit: 200, ...(cursor === null ? {} : { cursor }) });
    entries = [...page.items, ...entries];
    cursor = page.nextCursor;
  } while (cursor !== null && (entries[0]?.turn ?? 0) >= turn);
  const read = readWorkflowBlock(entries.flatMap((e) => (e.turn === turn && e.item.type === 'text' ? [e.item.text] : [])).join('\n\n'));
  if (read.state !== 'ready') throw new Error('no_block');
  return draftOf(read.draft, { sessionId, stepRunId, turn });
}
