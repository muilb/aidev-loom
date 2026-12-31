// Workflow đã lưu, viết thành một file chữ để đính kèm vào chat (F05 R12, AC-05-34; T-05-60). Chỉ là dữ liệu cho AI đọc: cách trả lời nằm ở
// phần app viết kèm tin "Soạn workflow".
import type { WorkflowText } from '../editor/yaml-text.ts';

export function workflowFile(id: string, { yaml, prompts }: WorkflowText): File {
  const parts = [{ path: `${id}.yaml`, text: yaml }, ...prompts].map(({ path, text }) => `===== ${path} =====\n${text.trimEnd()}\n`);
  return new File([parts.join('\n')], `workflow-${id}.txt`, { type: 'text/plain' });
}
