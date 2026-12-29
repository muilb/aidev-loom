// Icon thanh icon (F16 R2): SVG nội tuyến, nét theo `currentColor` (theo theme), luôn `aria-hidden` — tên cho trình
// đọc màn hình nằm ở nút (NFR-09).
import type { ScreenId } from '../screens/ids.ts';

const PATHS: Record<ScreenId, string> = {
  // khung hội thoại
  sessions: 'M4 5h16v11H9l-5 4z',
  // các nút nối nhau
  workflows: 'M5 4h5v5H5zM14 15h5v5h-5zM7.5 9v4.5h9V15',
  // thư mục
  projects: 'M3 6h6l2 2h10v11H3z',
  // lá bài xếp chồng
  memory: 'M7 3h12v14H7zM4 7v14h12',
  // danh sách có dấu
  audit: 'M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1',
  // ba cột thẻ
  board: 'M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v11h-4z',
  // chuông
  needsYou: 'M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4',
  // bánh răng (giản lược)
  settings: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
};

/** Cửa sổ có thanh tiêu đề: "Cửa sổ chính" trên thanh icon của cửa sổ project (F16 R27). */
const MAIN_WINDOW = 'M3 5h18v14H3zM3 9h18';

export const ScreenIcon = ({ screen }: { screen: ScreenId }) => <Icon d={PATHS[screen]} />;
export const MainWindowIcon = () => <Icon d={MAIN_WINDOW} />;

function Icon({ d }: { d: string }) {
  return (
    <svg className="shell-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
