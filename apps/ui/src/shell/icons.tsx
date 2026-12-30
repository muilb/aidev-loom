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
const BUTTON_PATHS = {
  plus: 'M12 5v14M5 12h14',
  // bánh răng tám răng, rõ hơn icon `settings` ở cỡ nhỏ
  gear: 'M10.4 5.2L10.7 2.5L13.3 2.5L13.6 5.2L15.7 6.1L17.8 4.3L19.7 6.2L17.9 8.3L18.8 10.4L21.5 10.7L21.5 13.3L18.8 13.6L17.9 15.7L19.7 17.8L17.8 19.7L15.7 17.9L13.6 18.8L13.3 21.5L10.7 21.5L10.4 18.8L8.3 17.9L6.2 19.7L4.3 17.8L6.1 15.7L5.2 13.6L2.5 13.3L2.5 10.7L5.2 10.4L6.1 8.3L4.3 6.2L6.2 4.3L8.3 6.1zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  // kẹp giấy
  clip: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7L9.5 17a1.7 1.7 0 0 1-2.4-2.4L15 6.7',
  close: 'M6 6l12 12M18 6L6 18',
  // khung ảnh có núi
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  // trang chữ
  text: 'M6 3h9l3 3v15H6zM9 10h6M9 14h6M9 18h4',
};

export const ScreenIcon = ({ screen }: { screen: ScreenId }) => <Icon d={PATHS[screen]} />;
export const MainWindowIcon = () => <Icon d={MAIN_WINDOW} />;
/** Icon của `IconButton`. */
export const ButtonIcon = ({ name }: { name: keyof typeof BUTTON_PATHS }) => <Icon d={BUTTON_PATHS[name]} size={18} />;

function Icon({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg className="shell-icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
