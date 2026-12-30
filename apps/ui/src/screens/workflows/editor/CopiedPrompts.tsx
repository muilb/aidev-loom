// Nhắc các file prompt chép từ project mà người dùng chưa mở xem (F05 R2). Chỉ nhắc, không chặn Lưu.
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { PromptFile } from './prompt-files.ts';
import { tabOf } from './PromptTabs.tsx';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';

export interface CopiedPromptsProps {
  state: WorkflowDraftState;
  files: readonly PromptFile[];
  /** Tab đang chọn. */
  chosen: string;
  openFile(path: string, apply: () => void): void;
}

export function CopiedPrompts({ state, files, chosen, openFile }: CopiedPromptsProps) {
  const { t } = useTranslation('f05');
  const { text, edit } = state;
  const unread = files.filter((f) => f.used && f.text !== null && text?.unread?.includes(f.key));
  const seen = unread.find((f) => tabOf(f) === chosen)?.key;
  useEffect(() => {
    if (seen !== undefined) edit((now) => ({ unread: now.unread?.filter((key) => key !== seen) }));
  });
  const [next] = unread;
  return (
    <div role="status">
      {next && (
        <p className="sh-warn-line">
          ⚠ {t('prompts.unread', { count: unread.length })}{' '}
          <button type="button" className="sh-btn" onClick={() => openFile(next.path, () => undefined)}>
            {t('prompts.openUnread', { file: visibleName(next.path) })}
          </button>
        </p>
      )}
    </div>
  );
}
