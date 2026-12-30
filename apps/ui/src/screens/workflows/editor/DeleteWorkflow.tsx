// Nút Xoá và hộp hỏi lại (F05 R9, AC-05-12; T-05-28). Gửi `hash` của bản đang mở: file đã đổi thì engine không xoá.
import { WORKFLOW_CHANGED } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertDialog } from 'radix-ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { useDraftStore } from '../../../shell/drafts.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { myDraftKey } from './my-drafts.ts';
import { refreshWorkflows, sourceKey } from './queries.ts';

export interface DeleteWorkflowProps {
  id: string;
  title: string;
  hash: string;
  dirty: boolean;
  /** Đã xoá; nơi gọi đóng khung này và đặt lại focus. */
  onDeleted(): void;
}

export function DeleteWorkflow({ id, title, hash, dirty, onDeleted }: DeleteWorkflowProps) {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const qc = useQueryClient();
  const store = useDraftStore();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () => engine.call('workflow.delete', { id, expectedHash: hash }),
    onSuccess: () => {
      store.clear(myDraftKey(id));
      setOpen(false);
      onDeleted();
      qc.removeQueries({ queryKey: sourceKey(id) });
      void refreshWorkflows(qc);
    },
    onError: () => void refreshWorkflows(qc),
  });
  const error = remove.isError ? toApiError(remove.error) : null;
  // Bản mới chưa ai xem: phải đóng hộp, xem lại rồi mới xoá được.
  const changed = error?.reason === WORKFLOW_CHANGED;
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (remove.isPending) return;
        remove.reset();
        setOpen(next);
      }}
    >
      <AlertDialog.Trigger asChild>
        <button ref={button} type="button" className="sh-btn sh-btn-danger">
          {t('delete.action')}
        </button>
      </AlertDialog.Trigger>
      <DialogFrame
        confirm
        danger
        stayOpen
        title={t('delete.title')}
        description={
          <>
            <p>
              <strong>
                <bdi>{visibleName(title)}</bdi>
              </strong>{' '}
              (<code>{id}</code>)
            </p>
            <p>{t('delete.about')}</p>
            <p>{t('delete.sessions')}</p>
            {dirty && <p className="sh-warn-line">⚠ {t('delete.unsaved')}</p>}
          </>
        }
        cancel={t('delete.cancel')}
        submit={t('delete.submit')}
        blocked={remove.isPending || changed}
        locked={remove.isPending}
        error={error === null ? undefined : changed ? t('delete.changed') : t('delete.failed', { code: error.code })}
        onSubmit={() => remove.mutate()}
        onReturnFocus={() => button.current?.focus()}
      />
    </AlertDialog.Root>
  );
}
