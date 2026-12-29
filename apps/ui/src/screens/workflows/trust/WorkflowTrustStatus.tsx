// Lối vào màn tin cậy workflow ngoài hộp thoại Session mới (F12 R2d, INV-21; T-05-15): màn Workflows và tab Workflows của project
// hiện trạng thái tin cậy của một workflow project ở commit cấu hình mặc định (`workflow.trustInfo`, cùng khoá query với
// `WorkflowTrustPanel`) và nút mở màn tin cậy. Việc tin cậy chỉ làm trong `WorkflowTrustPanel` (dấu "đã đọc", đúng bản đang hiện).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import type { WorkflowTrustTarget } from './WorkflowTrustPanel.tsx';
import './workflow-trust.css';

export interface WorkflowTrustStatusProps {
  projectId: string;
  id: string;
  onOpen(target: WorkflowTrustTarget): void;
}

export function WorkflowTrustStatus({ projectId, id, onOpen }: WorkflowTrustStatusProps) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const info = useQuery({ ...engineQuery(engine, 'workflow.trustInfo', { projectId, id }), staleTime: 0 });
  const state = info.data?.state;
  return (
    <p className="wt-status" data-trust={state}>
      {info.isPending ? (
        <span role="status">{t('common:status.loading')}</span>
      ) : info.isError ? (
        <span className="wt-error">{t('workflowTrust.entry.loadError', { code: toApiError(info.error).code })}</span>
      ) : state === 'trusted' ? (
        <span>✓ {t('workflowTrust.entry.trusted')}</span>
      ) : (
        <span className="wt-warn">⚠ {t('workflowTrust.entry.untrusted')}</span>
      )}{' '}
      <button type="button" onClick={() => onOpen({ projectId, id })}>
        {t(state === 'trusted' ? 'workflowTrust.entry.review' : 'workflowTrust.entry.open')}
      </button>
    </p>
  );
}

/**
 * Màn tin cậy đang mở ở lối vào này. Tin cậy xong: đọc lại trạng thái (khi màn tin cậy còn gắn, để trạng thái mới có ngay khi
 * đóng) rồi đóng; `onClosed` để trả focus cho người dùng bàn phím.
 */
export function useWorkflowTrustEntry(onClosed?: () => void) {
  const qc = useQueryClient();
  const [target, setTarget] = useState<WorkflowTrustTarget | null>(null);
  const close = () => {
    setTarget(null);
    onClosed?.();
  };
  return {
    target,
    open: setTarget,
    back: close,
    done: () => {
      void qc.invalidateQueries({ queryKey: ['workflow.trustInfo'] }).finally(close);
    },
  };
}
