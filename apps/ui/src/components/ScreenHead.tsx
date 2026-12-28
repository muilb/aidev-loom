// Đầu trang dùng chung (T-16-52): tên đối tượng hoặc tên mục, nhãn trạng thái cạnh tên, dòng phụ, nút bên phải. Kiểu ở
// `theme/controls.css`. Tên do người dùng đặt thì nơi dùng tự đổi ký tự vô hình trước khi truyền vào.
import type { ReactNode } from 'react';

export interface ScreenHeadProps {
  title: ReactNode;
  /** `id` của tiêu đề, để vùng nội dung lấy làm tên (`aria-labelledby`). */
  id?: string | undefined;
  /** Cấp tiêu đề: 1 khi là tên màn, 2 khi là đối tượng đang mở trong màn. */
  level?: 1 | 2;
  /** Nhãn cạnh tên (`.sh-badge`). */
  badge?: ReactNode;
  /** Dòng phụ dưới tên: đường dẫn, câu giải thích. */
  sub?: ReactNode;
  /** Nút bên phải; khung hẹp thì xuống dòng. */
  actions?: ReactNode;
}

export function ScreenHead({ title, id, level = 1, badge, sub, actions }: ScreenHeadProps) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <header className="sh-screen-head">
      <div className="sh-screen-head-text">
        <div className="sh-screen-head-title">
          <Heading id={id}>{title}</Heading>
          {badge}
        </div>
        {sub !== undefined && <div className="sh-hint">{sub}</div>}
      </div>
      {actions !== undefined && <div className="sh-screen-head-actions">{actions}</div>}
    </header>
  );
}
