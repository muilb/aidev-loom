// Đọc danh sách workflow nên có trong câu trả lời (F05 R14, AC-05-30; T-05-54). Danh sách chỉ là chữ: mỗi mục người dùng chọn thành một lượt
// "Soạn workflow" riêng. Đứng riêng với tin gửi đi vì hội thoại luôn cần phần này, còn tin thì chỉ cần khi bấm gửi.
import type { z } from 'zod';
import { readJsonBlock } from '../board/block.ts';
import { WORKFLOW_KIT_FENCE, type WorkflowKitList, WorkflowKitListSchema } from '../workflow-kit-list.ts';
import { blockFields, type WorkflowBlockProblem } from './block.ts';

export type KitListRead = { state: 'none' } | { state: 'broken'; problems: WorkflowBlockProblem[] } | { state: 'ready'; list: WorkflowKitList };

/** Chỉ gọi với câu trả lời của tin nhờ đọc kit. File, thứ tự chạy đúng hay sai thì kiểm tiếp bằng `kitListProblems`. */
export function readKitList(reply: string): KitListRead {
  const json = readJsonBlock(reply, WORKFLOW_KIT_FENCE);
  if (json.state !== 'json') return json;
  const r: z.ZodSafeParseResult<WorkflowKitList> = WorkflowKitListSchema.safeParse(json.value);
  return r.success ? { state: 'ready', list: r.data } : { state: 'broken', problems: blockFields(r.error) };
}
