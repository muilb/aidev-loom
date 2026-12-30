// File prompt chép từ project khi nhân bản (F05 R2): kể tên ngay lúc vừa nhân bản, và nhắc các file chưa mở xem trước khi Lưu. Chỉ nhắc,
// không chặn Lưu.
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { tabOf } from './file-tab.ts';
import type { MyDraft } from './my-drafts.ts';
import type { PromptFile } from './prompt-files.ts';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';

/** Danh sách ở đầu ô soạn, tới khi bản sao được lưu. */
export function CopiedList({ draft, files }: { draft: MyDraft | null; files: readonly PromptFile[] }) {
  const { t } = useTranslation('f05');
  const copied = draft?.hash === null ? files.filter((f) => f.used && draft.copied?.includes(f.key)) : [];
  if (copied.length === 0) return null;
  return (
    <div className="wf-hint">
      <p>{t('prompts.copied', { count: copied.length })}</p>
      <ul className="wf-error-files">
        {copied.map((f) => (
          <li key={f.key}>
            <bdi>{visibleName(f.path)}</bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface CopiedPromptsProps {
  state: WorkflowDraftState;
  files: readonly PromptFile[];
  /** Tab đang chọn. */
  chosen: string;
  openFile(path: string, apply: () => void): void;
}

export function CopiedPrompts({ state, files, chosen, openFile }: CopiedPromptsProps) {
  const { t } = useTranslation('f05');
  const { edit } = state;
  const unread = files.filter((f) => f.unread);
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
