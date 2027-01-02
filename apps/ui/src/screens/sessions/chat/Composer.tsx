// Ô nhập chat (F04 R4): `Enter` gửi, `Shift+Enter` xuống dòng — phím lấy từ `contracts/shortcuts.ts` (vùng `composer`).
// `@` gợi ý đường dẫn file trong project (`project.files`, xem useMention).
// Chỉ gửi được khi chat đang rảnh (`waiting(input)`). Bấm gửi là ô trống ngay (R4b); lỗi hiện theo mã (không dùng
// `message`), chữ và đính kèm trở lại ô, đứng trước phần người dùng đã thêm. Mỗi chat giữ riêng những gì đang soạn (`useChatDraft`).
import { findShortcut, type ApiError, type Attachment, type Id } from '@aidev/contracts';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AttachButton, isAttachmentError } from '../../../components/attachments/index.ts';
import { toApiError } from '../../../engine/transport.ts';
import type { DraftComposer } from '../../board/drafts/useDraftMessage.ts';
import type { WorkflowComposer } from '../../workflows/ai-draft/useWorkflowMessage.ts';
import { DraftButton } from './DraftButton.tsx';
import { MENTION_LIST_ID, MentionList, mentionOptionId } from './MentionList.tsx';
import { ComposerFiles } from './ComposerFiles.tsx';
import { useProcessSources } from './process.ts';
import { ProcessHint } from './ProcessHint.tsx';
import { useChatDraft } from './useChatDraft.ts';
import type { ChatAttachments } from './useChatAttachments.ts';
import { useMention } from './useMention.ts';

/** "Soạn workflow" chỉ báo số ký tự còn lại từ mức này, để dòng nút không có hai con số cùng lúc. */
const LEFT_SHOWN = 1_000;

export interface ComposerProps {
  sessionId: Id;
  /** Gửi tin; ném lỗi engine khi không gửi được. */
  send(text: string | (() => Promise<string>), attachments: readonly Attachment[]): Promise<void>;
  /** Đính kèm của tin đang soạn (F18). */
  files: ChatAttachments;
  /** Chat đang rảnh, nhận tin mới. */
  canSend: boolean;
  /** Project của chat; `null` → không có gợi ý `@` (chat không truy cập file, AC-04-05). */
  projectId?: Id | null;
  /** Chat có project: nút "Soạn thẻ" (R11) và "Soạn workflow" (R12). */
  draft?: DraftComposer;
  workflow?: WorkflowComposer;
  /** Ô chọn provider + model, đứng trong khung ô nhập cạnh nút Gửi (R6, §5). */
  agent?: ReactNode;
}

function SendError({ error }: { error: ApiError }) {
  const { t } = useTranslation('f04');
  return (
    <p className="ch-error" role="alert">
      {isAttachmentError(error) ? t('f18:sendFailed') : error.reason === 'kit_changed' ? t('process.gone', { files: error.details?.['files'] ?? '' }) : t('composer.failed', { code: error.code })}
    </p>
  );
}

export function Composer({ sessionId, send: submit, files, canSend, projectId = null, draft, workflow, agent }: ComposerProps) {
  const { t } = useTranslation('f04');
  const { value: text, set: setText } = useChatDraft(sessionId, 'text', '');
  const [sending, setSending] = useState(false);
  const { value: error, set: setError } = useChatDraft<ApiError | null>(sessionId, 'error', null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const process = useProcessSources(workflow ? projectId : null, sessionId, text);
  const mention = useMention(projectId, text, setText, inputRef, process.sources, process.picked);
  const idle = canSend && files.canSend && !sending;
  const ready = idle && text.trim() !== '';
  const leftOf = (d: DraftComposer) => (text.trim() === '' ? null : d.left(text));

  /** `as`: gửi kèm phần app viết. */
  const send = async (as?: DraftComposer) => {
    if (!(as ? idle : ready)) return;
    setSending(true);
    setError(null);
    const sent = files.attachments.take();
    try {
      setText('');
      await submit(as ? async () => (as === workflow ? workflow.build(text, await process.read()) : as.build(text)) : text, sent);
    } catch (err) {
      setText((cur) => (cur.trim() === '' ? text : `${text}\n${cur}`));
      files.attachments.putBack(sent);
      setError(toApiError(err));
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return; // IME tiếng Nhật: Enter xác nhận chữ, không gửi.
    if (mention.onKeyDown(e)) return;
    if (findShortcut(e, ['composer'])?.id === 'composer.send') {
      e.preventDefault();
      void send();
    }
  };

  return (
    <form className="ch-composer" onSubmit={(e) => (e.preventDefault(), void send())}>
      <MentionList mention={mention} label={t('mention.label')} />
      <div className="ch-box" data-dragging={files.input.dragging} {...files.input.bind}>
        <textarea
          ref={inputRef}
          className="ch-input"
          aria-autocomplete="list"
          aria-controls={mention.open ? MENTION_LIST_ID : undefined}
          aria-activedescendant={mention.open ? mentionOptionId(mention.active) : undefined}
          aria-label={t('composer.label')}
          placeholder={t('composer.placeholder')}
          value={text}
          rows={3}
          onChange={(e) => {
            setText(e.target.value);
            mention.track(e.target.value, e.target.selectionStart);
          }}
          onSelect={(e) => mention.track(e.currentTarget.value, e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
        />
        <ComposerFiles files={files} onRemoved={() => inputRef.current?.focus()} />
        <ProcessHint process={process} />
        <div className="ch-box-foot">
          <AttachButton onFiles={files.attachments.add} />
          {agent}
          {draft && <DraftButton kind="draft" left={leftOf(draft)} idle={idle} onClick={() => void send(draft)} />}
          {workflow && <DraftButton kind="workflowDraft" left={leftOf(workflow)} showFrom={LEFT_SHOWN} idle={idle} onClick={() => void send(workflow)} />}
          <button type="submit" className="ch-send" disabled={!ready}>
            {t('composer.send')}
          </button>
        </div>
      </div>
      {error && <SendError error={error} />}
    </form>
  );
}
