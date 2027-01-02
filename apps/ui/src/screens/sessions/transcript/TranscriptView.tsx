// Danh sách transcript ảo hoá (F03 R4, AC-03-03: transcript lớn chỉ dựng phần đang nhìn thấy — TanStack Virtual).
// - Tự cuộn xuống cuối khi có dòng mới hoặc khung đổi chiều cao, chỉ khi người dùng đang ở cuối; tin chính họ vừa gửi thì
//   luôn cuộn tới.
// - Cuộn gần đầu → tải trang cũ hơn; giữ nguyên vị trí đang đọc khi chèn trang cũ vào đầu.
// - Nút "Tải tin cũ hơn" cho bàn phím / trình đọc màn hình (NFR-09).
// - `tail` (chữ dở đang viết, F03 R4c) đứng sau các dòng, NGOÀI vùng `role="log"` (vùng live ngầm định): trình đọc màn hình
//   không đọc từng mẩu. Tail đổi khi đang ở cuối → cuộn theo như dòng mới (nhảy thẳng, không cuộn mượt).
// Component thuần: nhận dòng đã dựng (`buildRows`), dùng chung cho tab Hội thoại (F03) và khung chat (F04).
import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranscriptRow, TurnRow } from './model.ts';
import { TranscriptRowView } from './TranscriptRowView.tsx';

/** Cách đáy ≤ ngưỡng này (px) coi như "đang ở cuối". */
export const AT_BOTTOM_PX = 48;
/** Cách đỉnh ≤ ngưỡng này (px) thì tải trang cũ hơn. */
export const LOAD_OLDER_PX = 240;
const ESTIMATED_ROW_PX = 56;

export interface TranscriptViewProps {
  rows: readonly TranscriptRow[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder(): void;
  /** Nhãn vùng cho trình đọc màn hình (đã dịch). */
  label: string;
  /** Phần gắn dưới dòng mở lượt (dòng Memory, F03 R14); nên ổn định (`useCallback`). */
  turnExtra?: ((row: TurnRow) => ReactNode) | undefined;
  /** Phần sau dòng cuối, ngoài vùng `log`: chữ dở đang viết (R4c). */
  tail?: ReactNode;
}

interface Snapshot {
  first: string | undefined;
  last: string | undefined;
  scrollHeight: number;
  scrollTop: number;
  /** Chiều cao khung: dòng "đang làm gì", ô nhập hiện ra làm khung thấp đi. */
  height: number;
  tail: ReactNode;
  /** Tổng chiều cao các dòng: dòng cuối cao lên sau khi hiện (phần vẽ nạp sau, dữ liệu về muộn). */
  size: number;
}

/** Một dòng; memo theo dòng để đợt chữ dở chỉ vẽ lại phần chữ dở, không vẽ lại các dòng khác (AC-03-20). */
const RowItem = memo(function RowItem({ row, turnExtra }: { row: TranscriptRow; turnExtra: TranscriptViewProps['turnExtra'] }) {
  return <TranscriptRowView row={row} extra={row.kind === 'turn' ? turnExtra?.(row) : undefined} />;
});

/** Nút mở, gập một chỗ. */
const TOGGLE = '[aria-expanded], summary';

export function TranscriptView({ rows, hasOlder, loadingOlder, onLoadOlder, label, turnExtra, tail }: TranscriptViewProps) {
  const { t } = useTranslation('f03');
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  /** Người dùng đã mở hay gập một chỗ trong hội thoại từ khi có dòng cuối này: dòng cao lên vì vậy thì không cuộn theo. */
  const toggled = useRef(false);
  const prev = useRef<Snapshot>({ first: undefined, last: undefined, scrollHeight: 0, scrollTop: 0, height: 0, tail: undefined, size: 0 });

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ROW_PX,
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 6,
  });

  const height = virtualizer.scrollRect?.height ?? 0;
  const size = virtualizer.getTotalSize();
  // Sau mỗi lần đổi dòng: chèn đầu → giữ chỗ đang đọc; thêm cuối (dòng hay chữ dở) khi đang ở cuối → cuộn theo. Dòng cuối
  // là dòng cuối của danh sách ảo; cuộn tới nó với `align: 'end'` là cuộn hết khung, gồm cả `tail`.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const first = rows[0]?.key;
    const end = rows[rows.length - 1];
    const p = prev.current;
    const rowAdded = end?.key !== p.last;
    if (rowAdded) toggled.current = false;
    const justSent = rowAdded && end?.kind === 'user' && end.unsent;
    /** Hết ở cuối dù người dùng không cuộn: có dòng hay chữ dở mới, khung đổi chiều cao, hoặc dòng tự cao lên. */
    const pushedOff = rowAdded || height !== p.height || tail !== p.tail || (size !== p.size && !toggled.current);
    if (el && p.first !== undefined && first !== p.first && rows.some((r) => r.key === p.first)) {
      el.scrollTop = p.scrollTop + (el.scrollHeight - p.scrollHeight);
    } else if (justSent || (atBottom.current && pushedOff)) {
      virtualizer.scrollToIndex(rows.length - 1, { align: 'end' });
    }
    prev.current = { first, last: end?.key, scrollHeight: el?.scrollHeight ?? 0, scrollTop: el?.scrollTop ?? 0, height, tail, size };
  }, [rows, virtualizer, height, tail, size]);
  // Enter và Space trên nút cũng thành `click`. Bấm để chọn chữ, để chép hay để gửi thì không tính.
  const onClick = (e: MouseEvent) => {
    if (e.target instanceof Element && e.target.closest(TOGGLE)) toggled.current = true;
  };

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_PX;
    prev.current = { ...prev.current, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    if (el.scrollTop <= LOAD_OLDER_PX && hasOlder && !loadingOlder) onLoadOlder();
  }, [hasOlder, loadingOlder, onLoadOlder]);

  const items = virtualizer.getVirtualItems();
  return (
    <div ref={scrollRef} className="tr-scroll vscroll" role="region" aria-label={label} tabIndex={0} onScroll={onScroll} onClickCapture={onClick}>
      {(hasOlder || loadingOlder) && (
        <div className="tr-older">
          {loadingOlder ? (
            <p role="status">{t('common:status.loading')}</p>
          ) : (
            <button type="button" onClick={onLoadOlder}>
              {t('transcript.loadOlder')}
            </button>
          )}
        </div>
      )}
      <div className="tr-canvas" role="log" aria-label={label} style={{ height: size }}>
        <div className="tr-window" style={{ transform: `translateY(${items[0]?.start ?? 0}px)` }}>
          {items.map((v) => {
            const row = rows[v.index];
            return row ? (
              <div key={v.key} ref={virtualizer.measureElement} data-index={v.index} className="tr-row">
                <RowItem row={row} turnExtra={turnExtra} />
              </div>
            ) : null;
          })}
        </div>
      </div>
      {tail}
    </div>
  );
}
