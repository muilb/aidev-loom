// Tin nhờ AI đọc cả kit lệnh, skill, tài liệu (F05 R14, AC-05-30; T-05-54).
import { attachTo, type AttachedMessage, dataLine, dataList } from '../board/attached.ts';
import { WORKFLOW_FITS, WORKFLOW_KIT_FENCE, WORKFLOW_KIT_LIST_LIMITS } from '../workflow-kit-list.ts';
import { WORKFLOW_DRAFT_LIMITS } from './block.ts';
import { DATA_NOT_INSTRUCTIONS, sourceLine, type WorkflowMessageSource } from './message.ts';

export interface KitListMessageInput {
  /** Câu hiện trong hội thoại. */
  text: string;
  /**
   * `repo`: file đã chọn trong repo, tối đa `WORKFLOW_KIT_LIST_LIMITS.files`. `attached`: tên các file đi kèm chính tin này, sau
   * khi đánh số bằng `attachedNames`. `earlier`: kit đã gửi trong chat này, nhờ AI sửa danh sách.
   */
  kit: { from: 'repo'; files: readonly WorkflowMessageSource[] } | { from: 'attached'; names: readonly string[] } | { from: 'earlier' };
  workflows: readonly { id: string; title: string }[];
}

const REPLY = `The user has a kit: a set of commands, skills or documents that describe ways of working. Propose which workflows this application should have to cover the kit. This is only a list: do not write any workflow yet, and never write files.

Read every file of the kit. Then reply with one short sentence and exactly one block in this form, and no other block with that name:

\`\`\`${WORKFLOW_KIT_FENCE}
{"workflows": [{"id": "<lowercase-id>", "title": "...", "does": "...", "files": ["<file exactly as listed>"], "after": ["<id that runs before it>"], "fit": "${WORKFLOW_FITS.join('" | "')}", "reason": "..."}]}
\`\`\`

- The block is valid JSON with every key shown. At most ${WORKFLOW_KIT_LIST_LIMITS.items} workflows, in the order they are run. Each id is used once. When asked to change the list, send the whole block again.
- One workflow is one piece of work a person starts and finishes. Files that only support another file belong to that workflow, not to one of their own.
- files: the kit files this workflow is made from. after: ids from this list only, [] when it can run on its own. The application does not start the next workflow by itself.
- fit: "fit" when every step can be done by an agent in this repository, a command, a review, an approval or a pull request; "partial" when a person must do some steps outside the application; "none" for a guide, a periodic checklist or work away from the computer. reason: one sentence saying why.
- title, does and reason: in the language the user writes in, short. does: at most two sentences.`;

/**
 * Tin nhờ AI đọc kit. Danh sách file không bao giờ bị cắt: dài quá thì `left` âm và không gửi được (F05 R14 "không tự cắt"). Chỉ danh sách
 * workflow đang có bị cắt khi thiếu chỗ.
 */
export function kitListMessage({ text, kit, workflows }: KitListMessageInput): AttachedMessage {
  const files =
    kit.from === 'repo'
      ? `Files of the kit, in this repository (what a file relies on was found by pattern and may be incomplete; the agent cannot use it):\n${dataList('kit', kit.files.map(sourceLine), Infinity)}`
      : kit.from === 'attached'
        ? `The kit is the files attached to this message. A number after a name, such as "SKILL.md (2)", means the second file with that name attached in this conversation, counting from the start:\n${dataList('kit', kit.names.map(dataLine), Infinity)}`
        : 'The kit is the one listed earlier in this conversation.';
  const fixed = [REPLY, DATA_NOT_INSTRUCTIONS, files, 'Existing workflows (id: title). Do not reuse an id:'].join('\n\n');
  const room = Math.max(0, WORKFLOW_DRAFT_LIMITS.attachment - fixed.length - 1);
  return attachTo('workflow-kit', text, `${fixed}\n${dataList('workflows', workflows.map((w) => `${w.id}: ${dataLine(w.title)}`), room)}`);
}
