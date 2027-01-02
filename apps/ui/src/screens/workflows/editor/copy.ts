// Dựng bản sao của một workflow (F05 R2; T-05-28), chưa ghi gì: `id`, tiêu đề và thư mục prompt mới. Prompt phải ở thư mục riêng vì mọi
// workflow của người dùng chung một thư mục, và engine không cho bản mới đè file prompt đã có (`workflow_exists`).
import { WorkflowIdSchema } from '@aidev/contracts';
import { fileKey, movePrompts, readField, withField, type WorkflowText } from './yaml-text.ts';

const ID_MAX = 40;
const TITLE_MAX = 200;

/** `implement` → `implement-2`; đã có thì số kế tiếp. Trống (không đọc được `id`) → `workflow-2`. */
export function nextId(id: string, taken: ReadonlySet<string>): string {
  const stem = id.replace(/-\d{1,3}$/, '') || id || 'workflow';
  for (let n = 2; ; n++) {
    const tail = `-${n}`;
    const next = stem.slice(0, ID_MAX - tail.length) + tail;
    if (!taken.has(next)) return next;
  }
}

/** Thư mục chưa có prompt nào của workflow khác. */
function freeDir(id: string, prompts: readonly string[]): string {
  const used = prompts.map(fileKey);
  for (let n = 1; ; n++) {
    const dir = `prompts/${id}${n === 1 ? '' : `-${n}`}`;
    if (!used.some((p) => p === dir || p.startsWith(`${dir}/`))) return dir;
  }
}

export interface CopyInput {
  text: WorkflowText;
  /** `id` của bản gốc. */
  id: string;
  /** Tiêu đề của bản sao thứ `n` (từ 1); dài quá mức cho phép thì giữ tiêu đề cũ. */
  title(n: number): string;
  /** Tiêu đề đã có, của mọi nguồn và mọi bản nháp. */
  titles: ReadonlySet<string>;
  /** `id` đã có, của mọi nguồn và mọi bản nháp. */
  ids: ReadonlySet<string>;
  /** File prompt đang có của người dùng, kể cả trong bản nháp. */
  prompts: readonly string[];
}

/** null = không thấy dòng `id` để sửa. */
export function copyOf({ text, id, title, titles, ids, prompts }: CopyInput): (WorkflowText & { id: string }) | null {
  // Người dùng đã tự đổi sang một `id` chưa ai dùng rồi mới bấm Nhân bản: giữ đúng `id` và tiêu đề đó.
  const typed = readField(text.yaml, 'id');
  const own = typed !== null && typed !== id && WorkflowIdSchema.safeParse(typed).success && !ids.has(typed);
  const to = own ? typed : nextId(id, ids);
  const renamed = own ? text.yaml : withField(text.yaml, 'id', to);
  if (renamed === null) return null;
  let n = 1;
  while (titles.has(title(n))) n++;
  const yaml = own ? renamed : ((title(n).length <= TITLE_MAX ? withField(renamed, 'title', title(n)) : null) ?? renamed);
  return { id: to, ...movePrompts({ yaml, prompts: text.prompts }, freeDir(to, prompts)) };
}
