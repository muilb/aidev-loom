// Thẻ mặc định thu gọn của Settings (F12 R10, R11, R15, R17, R18; T-12-55, Owner chốt 2026-12-28, issue #690 điểm 22): tiêu đề và một
// dòng tóm tắt luôn hiện, phần giải thích dài và danh sách chỉ xem mở ra khi bấm. Nội dung vẫn được gắn lúc đóng, nên ô đang gõ và kết
// quả thử còn nguyên. Cảnh báo phải thấy ngay thì truyền vào `always`.
import type { ReactNode } from 'react';

export interface MoreCardProps {
  /** `id` của tiêu đề; nội dung bên trong có thể dùng làm tên. */
  id: string;
  title: string;
  summary: ReactNode;
  level?: 3 | 4;
  always?: ReactNode;
  children: ReactNode;
}

export function MoreCard({ id, title, summary, level = 3, always, children }: MoreCardProps) {
  const Heading = level === 3 ? 'h3' : 'h4';
  return (
    <section className="st-group" aria-labelledby={id}>
      {always}
      <More
        summary={
          <>
            <Heading id={id}>{title}</Heading>
            <span className="st-hint">{summary}</span>
          </>
        }
      >
        {children}
      </More>
    </section>
  );
}

/** Phần thu gọn không có khung riêng, dùng trong một thẻ khác. */
export function More({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details className="st-more">
      <summary>{summary}</summary>
      <div className="st-more-body">{children}</div>
    </details>
  );
}
