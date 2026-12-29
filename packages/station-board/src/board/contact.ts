// Lịch sử "mất liên lạc" và "nối lại" của máy đang giữ thẻ (F17 R26).
import type { Db } from '@aidev/adapter-store';
import { readCard } from '../store/cards.ts';
import { appendChange } from '../store/changes.ts';
import { takeContactChanges } from '../store/claims.ts';

/** "Mất liên lạc" xảy ra khi không có lệnh nào, nên trạm tự ghi một dòng để app khác nhận được (R26). Người và máy là của bên giữ thẻ. */
export function recordContactChanges(db: Db, now: number): void {
  db.tx(() => {
    for (const { cardId, memberId, deviceId, lost } of takeContactChanges(db, now)) {
      const projectId = readCard(db, cardId)?.projectId;
      if (projectId) appendChange(db, { memberId, deviceId }, now, { kind: 'card', projectId, cardId, action: lost ? 'card.lost' : 'card.found' });
    }
  });
}
