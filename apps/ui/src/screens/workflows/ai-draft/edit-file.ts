// Workflow đã lưu, viết thành một file chữ để đính kèm vào chat (F05 R12, AC-05-34; T-05-60). Chỉ là dữ liệu cho AI đọc: cách trả lời nằm ở
// phần app viết kèm tin "Soạn workflow".
import type { SessionDetail } from '@aidev/contracts';
import type { MyDraft } from '../editor/my-drafts.ts';

/** Tên file mang phần đầu mã băm của bản đang lưu lúc nhờ: đủ để biết sau đó file có đổi không. */
const HASH_PART = 8;
const nameOf = (id: string, hash: string) => `workflow-${id}-${hash.slice(0, HASH_PART)}.txt`;

/** Bản `hash` khác bản đã gửi cho AI ở lần nhờ gần nhất trong chat (đính kèm mới nhất đứng trước). Không có đính kèm nào của `id` → không biết, không báo. */
export function changedSinceAsk(id: string, hash: string, attachments: SessionDetail['attachments'] = []): boolean {
  const sent = attachments.find(({ name }) => name.length === nameOf(id, hash).length && name.startsWith(`workflow-${id}-`));
  return sent !== undefined && sent.name !== nameOf(id, hash);
}

export function workflowFile(id: string, { yaml, prompts, hash }: MyDraft): File {
  const parts = [{ path: `${id}.yaml`, text: yaml }, ...prompts].map(({ path, text }) => `===== ${path} =====\n${text.trimEnd()}\n`);
  return new File([parts.join('\n')], nameOf(id, hash ?? ''), { type: 'text/plain' });
}
