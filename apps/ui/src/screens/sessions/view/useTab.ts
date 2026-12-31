// Tab đang mở của màn session. Session bắt đầu từ PR đã xong **trước** lúc mở màn, tab Kiểm tra có kết quả thì vào thẳng đó (F10 R20); xong trong lúc đang xem
// thì không tự nhảy. So bằng giờ kết thúc, không bằng trạng thái lúc dựng màn: bản nhớ tạm có thể còn ghi "đang chạy" cho tới khi đọc lại.
import { TERMINAL_STATES, type SessionDetail } from '@aidev/contracts';
import { useState } from 'react';

export type TabKey = 'conversation' | 'changes' | 'checks' | 'events';

export function useTab(session: Pick<SessionDetail, 'fromPr' | 'state' | 'endedAt'>, hasResults: boolean): [TabKey, (tab: TabKey) => void] {
  const [openedAt] = useState(() => Date.now());
  // null = chưa ai chọn tab.
  const [tab, setTab] = useState<TabKey | null>(null);
  const finished = session.fromPr !== undefined && TERMINAL_STATES.includes(session.state) && session.endedAt !== null && session.endedAt <= openedAt;
  if (tab === null && finished && hasResults) setTab('checks');
  return [tab ?? 'conversation', setTab];
}
