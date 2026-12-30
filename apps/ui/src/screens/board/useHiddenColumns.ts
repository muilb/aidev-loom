// Cột đang ẩn của bảng (F17 §5, AC-17-41; T-17-64): nhớ theo từng project ở `ui.board`, cửa sổ project nhớ riêng (F16 R25).
import { CARD_COLUMNS, HIDDEN_COLUMNS_PROJECTS_MAX, type HiddenBoardColumns } from '@aidev/contracts';
import { useScreenExtra } from '../../shell/context.tsx';
import { useProjectList } from '../../shell/screen-project/useScreenProject.ts';
import type { Column } from './model.ts';

export function useHiddenColumns(projectId: string) {
  const [{ hiddenColumns = {} }, setExtra] = useScreenExtra('board');
  const projects = useProjectList();
  const hidden: ReadonlySet<Column> = new Set(hiddenColumns[projectId]);
  const toggle = (column: Column) => {
    const next: HiddenBoardColumns = CARD_COLUMNS.filter((c) => hidden.has(c) !== (c === column));
    // Luôn còn ít nhất một cột mở.
    if (next.length === CARD_COLUMNS.length) return;
    // Bỏ project đã gỡ; chưa đọc được danh sách thì giữ. Quá trần thì cả `ui.*` không lưu được, nên bỏ mục cũ nhất.
    const others = Object.entries(hiddenColumns).filter(([id]) => id !== projectId && (projects === undefined || projects.some((p) => p.id === id)));
    setExtra({ hiddenColumns: Object.fromEntries([...others, ...(next.length > 0 ? [[projectId, next] as const] : [])].slice(-HIDDEN_COLUMNS_PROJECTS_MAX)) });
  };
  return { hidden, toggle };
}
