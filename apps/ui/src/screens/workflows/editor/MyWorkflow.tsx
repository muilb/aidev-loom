// Khung chính khi mở một workflow "của tôi" (F05 R2, R8, R9, §5; T-05-28): đầu trang, trạng thái xác nhận bản sửa ngoài app (R2b), ô soạn
// và xem trước. Trạng thái ở `useWorkflowDraft`, `useSaveWorkflow`; ở đây chỉ ghép các phần, phần mới của T-05-29 đến T-05-32 thêm vào đây.
import type { WorkflowSummary } from '@aidev/contracts';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { UnsavedMark } from '../../../components/UnsavedMark.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode } from '../../sessions/common/visibleText.ts';
import { StepsPreview } from '../StepsPreview.tsx';
import { WorkflowTrustPanel } from '../trust/WorkflowTrustPanel.tsx';
import { WorkflowTrustStatus, useWorkflowTrustEntry } from '../trust/WorkflowTrustStatus.tsx';
import { WorkflowHead } from '../WorkflowHead.tsx';
import { DeleteWorkflow } from './DeleteWorkflow.tsx';
import { EditorPane } from './EditorPane.tsx';
import { myDraftKey } from './my-drafts.ts';
import { useSaveWorkflow } from './useSaveWorkflow.ts';
import { useWorkflowDraft, type WorkflowDraftState } from './useWorkflowDraft.ts';
import { readField } from './yaml-text.ts';
import './editor.css';

/** Vì sao khung này vừa được mở thay người dùng; vắng = họ tự chọn trong danh sách. */
export type Arrival = 'copied' | 'saved';

export interface MyWorkflowProps {
  /** Khoá của dòng đang mở. */
  id: string;
  /** Dòng của danh sách; vắng = chưa có file. */
  row: WorkflowSummary | undefined;
  projectId: string | null;
  arrival: Arrival | undefined;
  /** Mở một workflow khác của tôi: bản sao vừa tạo, hoặc bản vừa lưu dưới `id` khác. */
  onOpen(id: string, arrival: Arrival): void;
  /** Không còn gì để mở ở đây. */
  onGone(message: string): void;
}

/** Xem trước của bản đã lưu; T-05-29 thay bằng bảng bước của bản đang gõ. */
function PreviewPane({ state, projectId }: { state: WorkflowDraftState; projectId: string | null }) {
  const { t } = useTranslation('f05');
  if (!state.onDisk) return <p className="wf-hint wf-preview">{t('mine.previewNew')}</p>;
  return (
    <div>
      <StepsPreview workflow={{ id: state.id, source: 'user' }} projectId={projectId} />
      {state.dirty && <p className="wf-hint">{t('mine.previewSaved')}</p>}
    </div>
  );
}

function LoadError({ state }: { state: WorkflowDraftState }) {
  const { t } = useTranslation('f05');
  return (
    <p className="wf-error" role="alert">
      {t('mine.loadFailed', { code: toApiError(state.error).code })}{' '}
      <button type="button" className="sh-btn" onClick={state.retry}>
        {t('list.retry')}
      </button>
    </p>
  );
}

export function MyWorkflow({ id, row, projectId, arrival, onOpen, onGone }: MyWorkflowProps) {
  const { t } = useTranslation('f05');
  const article = useRef<HTMLElement>(null);
  const trust = useWorkflowTrustEntry(() => article.current?.focus());
  const state = useWorkflowDraft(id, row !== undefined);
  const save = useSaveWorkflow(state, (saved) => {
    if (saved !== id) onOpen(saved, 'saved');
  });
  useEffect(() => {
    if (arrival !== undefined) article.current?.focus();
  }, [arrival]);
  const yaml = state.text?.yaml ?? '';
  const title = row?.title ?? readField(yaml, 'title') ?? id;

  return (
    <article ref={article} tabIndex={-1} className="wf-selected" aria-labelledby="wf-selected-title">
      <WorkflowHead
        title={title}
        id={row?.id ?? readField(yaml, 'id') ?? id}
        meta={[t('group.user'), row ? t('row.steps', { count: row.stepCount }) : t('list.neverSaved')]}
        badge={<UnsavedMark prefix={myDraftKey(id)} />}
        copy={{ id, source: 'user', title, projectId, text: state.dirty ? (state.text ?? undefined) : undefined }}
        onCopied={(to) => onOpen(to, 'copied')}
        actions={row && state.text?.hash != null && <DeleteWorkflow id={id} title={title} hash={state.text.hash} dirty={state.dirty} onDeleted={() => onGone(t('delete.done', { title }))} />}
      />
      {row?.description && (
        <p>
          <bdi>{visibleCode(row.description)}</bdi>
        </p>
      )}
      {trust.target ? (
        <WorkflowTrustPanel target={trust.target} onDone={trust.done} onBack={trust.back} />
      ) : (
        <>
          {row && <WorkflowTrustStatus source="user" projectId={projectId ?? undefined} id={id} editing={state.dirty} onOpen={trust.open} />}
          {!row && <p className="wf-hint">{t(state.text?.hash === null ? 'mine.newHint' : 'mine.fileGone')}</p>}
          {state.error !== null && !state.dirty ? (
            <LoadError state={state} />
          ) : state.text === null ? (
            <p role="status">{t('common:status.loading')}</p>
          ) : (
            <div className="sh-two-col wf-editor">
              <EditorPane state={state} save={save} justSaved={arrival === 'saved'} onDiscarded={() => !row && onGone(t('discard.done', { title }))} />
              <PreviewPane state={state} projectId={projectId} />
            </div>
          )}
        </>
      )}
    </article>
  );
}
