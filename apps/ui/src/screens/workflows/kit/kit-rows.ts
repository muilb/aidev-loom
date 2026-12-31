// Các dòng của bảng nhập kit (F05 R14, AC-05-25, AC-05-27; T-05-53): dòng nào chọn sẵn, `id` nào chép được. Hàm thuần; engine vẫn kiểm lại
// lúc chép.
import { kitItemImportable, kitItemPreselected, WorkflowIdSchema, type WorkflowKitItem } from '@aidev/contracts';
import { nextId } from '../editor/copy.ts';

export interface Pick {
  on: boolean;
  id: string;
}

/** `clash`: giữ nguyên `id` thì trùng; `taken`: `id` mới cũng đã có; `twice`: hai dòng được chọn cùng `id`. */
export type IdProblem = 'format' | 'clash' | 'taken' | 'twice';

export interface KitRow extends Pick {
  item: WorkflowKitItem;
  importable: boolean;
  /** Chỉ có ở dòng được chọn. */
  problem: IdProblem | null;
}

/** Trùng trong kit thì vẫn giữ được `id` cho một file. */
const mustRename = (item: WorkflowKitItem) => item.clashes.some((c) => c !== 'kit');

function problemOf(item: WorkflowKitItem, id: string, taken: ReadonlySet<string>, chosen: readonly string[]): IdProblem | null {
  if (!WorkflowIdSchema.safeParse(id).success) return 'format';
  if (id === item.id ? mustRename(item) : taken.has(id)) return id === item.id ? 'clash' : 'taken';
  return chosen.filter((c) => c === id).length > 1 ? 'twice' : null;
}

/** `picks`: những dòng người dùng đã đổi, theo đường dẫn file. `taken`: mọi `id` đang có của người dùng và của app. */
export function kitRows(items: readonly WorkflowKitItem[], picks: ReadonlyMap<string, Pick>, taken: ReadonlySet<string>): KitRow[] {
  const rows = items.map((item) => ({ item, importable: kitItemImportable(item), ...(picks.get(item.path) ?? { on: kitItemPreselected(item), id: item.id ?? '' }) }));
  const chosen = rows.filter((r) => r.on).map((r) => r.id);
  return rows.map((r) => ({ ...r, problem: r.on ? problemOf(r.item, r.id, taken, chosen) : null }));
}

/** Tích hay bỏ tích một dòng. Tích dòng đang trùng tên thì gợi ý luôn một `id` chưa ai dùng. */
export function toggled(row: KitRow, rows: readonly KitRow[], taken: ReadonlySet<string>): Pick {
  if (row.on) return { on: false, id: row.id };
  const others = rows.filter((r) => r !== row);
  if (problemOf(row.item, row.id, taken, [row.id, ...others.filter((r) => r.on).map((r) => r.id)]) === null) return { on: true, id: row.id };
  return { on: true, id: nextId(row.id, new Set([...taken, ...rows.flatMap((r) => [r.id, r.item.id ?? ''])])) };
}
