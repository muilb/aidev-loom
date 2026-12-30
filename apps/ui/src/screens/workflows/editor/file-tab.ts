// Giá trị của từng tab ở màn soạn (F05 R6; T-05-30), dùng chung cho phần hiện và phần chọn tab.
import type { PromptFile } from './prompt-files.ts';

/** Tab của file workflow. */
export const WORKFLOW = 'workflow';
/** Giá trị của tab thành `id` trong trang nên không được có khoảng trắng. */
export const tabOf = (f: Pick<PromptFile, 'key'>) => `file-${encodeURIComponent(f.key)}`;
