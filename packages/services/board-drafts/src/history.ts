// Thẻ nháp nào đã thành thẻ nào, đọc từ nhật ký (F17 R45; plan §12.2): không có bảng riêng, nên còn nguyên sau khi mở lại app.
import { BOARD_EVENT_PAYLOAD_SCHEMAS, type DraftSource } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';

/** Trạm nhớ mã lệnh 30 ngày; trừ một ngày cho đồng hồ hai máy lệch nhau. */
const REMEMBERED_MS = 29 * 24 * 60 * 60 * 1000;

export interface Unsure {
  code: string;
  /** Trạm không còn nhận ra mã này: máy vừa nối lại, hoặc đã quá lâu. */
  forgotten: boolean;
}
export interface DraftHistory {
  created: Map<number, { cardId: string; number: number }>;
  /** Đã ghi mã mà chưa thấy kết quả. Các thẻ đi lần lượt, nên mỗi lần gửi chỉ thẻ đầu tiên chưa xong là có thể đã tới trạm. */
  unsure: Map<number, Unsure>;
  /** Các thẻ của lần gửi gần nhất. */
  last: number[];
}
export const draftSourceKey = (s: DraftSource): string => (s.kind === 'chat' ? `chat ${s.sessionId} ${s.stepRunId} ${s.turn}` : `file ${s.hash}`);

const SQL = `SELECT type, ts, payload_json AS payload FROM events
  WHERE type IN ('board_drafts_sent', 'board_draft_created', 'board_station_changed')
    AND coalesce(json_extract(payload_json, '$.projectId'), ?) = ? ORDER BY id`;
type Row = { type: 'board_drafts_sent' | 'board_draft_created' | 'board_station_changed'; ts: number; payload: string };

export function readDraftHistory({ db, now }: Pick<KernelRouter['services'], 'db' | 'now'>, projectId: string, source: DraftSource): DraftHistory {
  const key = draftSourceKey(source);
  const out: DraftHistory = { created: new Map(), unsure: new Map(), last: [] };
  let going: { index: number; code: string; at: number }[] = [];
  const settle = (): void => {
    const first = going[0];
    if (first && !out.created.has(first.index)) out.unsure.set(first.index, { code: first.code, forgotten: now() - first.at > REMEMBERED_MS });
    going = [];
  };
  for (const { type, ts, payload } of db.prepare(SQL).all<Row>(projectId, projectId)) {
    const p = BOARD_EVENT_PAYLOAD_SCHEMAS[type].safeParse(JSON.parse(payload)).data;
    if (!p) continue;
    if ('change' in p) {
      if (p.change !== 'joined') continue;
      settle();
      for (const u of out.unsure.values()) u.forgotten = true;
    } else if (draftSourceKey(p.source) !== key) continue;
    else if ('items' in p) {
      settle();
      going = p.items.map(([index, code]) => ({ index, code, at: ts }));
      out.last = p.items.map(([index]) => index);
    } else {
      going = going.filter((g) => g.code !== p.commandId);
      out.unsure.delete(p.index);
      out.created.set(p.index, { cardId: p.cardId, number: p.number });
    }
  }
  settle();
  return out;
}
