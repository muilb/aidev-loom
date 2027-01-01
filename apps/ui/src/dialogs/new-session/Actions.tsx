// Hàng nút ở chân hộp thoại Session mới: lỗi tạo, lý do chặn nút Bắt đầu và nút mở màn xử lý lý do đó (F02 R7).
import type { ApiError, WorkflowPreview } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { CreateError } from './CreateError.tsx';
import { isChecksMissing, isExplained, isTrustBlock, needsWorkflowTrust, serverBlock, type BlockReason } from './model.ts';

export interface ActionsProps {
  id: string;
  blocked: BlockReason | null;
  /** Chỗ trống trong câu lý do chặn. */
  blockedText: { roles: string; role: string; model: string };
  isChat: boolean;
  serverError: ApiError | null;
  budgetCap: WorkflowPreview['budgetCap'] | undefined;
  declared: ReadonlySet<string>;
  onCancel(): void;
  onOpenSecurity?: (() => void) | undefined;
  onOpenTrust?: (() => void) | undefined;
  onOpenChecks?: (() => void) | undefined;
  onOpenWorkflowTrust?: (() => void) | undefined;
}

export function Actions({ id, blocked, blockedText, isChat, serverError, budgetCap, declared, onCancel, onOpenSecurity, onOpenTrust, onOpenChecks, onOpenWorkflowTrust }: ActionsProps) {
  const { t } = useTranslation(['f02', 'f10']);
  const explained = isExplained(blocked);
  const server = serverError ? serverBlock(serverError) : undefined;
  // Engine từ chối vì đúng lý do nút Bắt đầu đang nêu → không nói hai lần.
  const repeated = server !== undefined && (server === blocked || (isTrustBlock(server) && isTrustBlock(blocked)));
  return (
    <div className="ns-actions">
      {serverError && !repeated && <CreateError error={serverError} declared={declared} budgetCap={budgetCap} />}
      {serverError?.code === 'audit_unavailable' && onOpenSecurity && (
        <button type="button" className="sh-btn" onClick={onOpenSecurity}>{t('error.openSecurity')}</button>
      )}
      {explained && (
        <p id={id} className="ns-hint ns-blocked">
          {blocked === 'card' || blocked === 'cardGone' ? t(`f10:reason.${blocked}`) : t(`blocked.${blocked}`, blockedText)}
        </p>
      )}
      {onOpenTrust && (isTrustBlock(blocked) || isTrustBlock(server)) && (
        <button type="button" className="sh-btn" onClick={onOpenTrust}>
          {t('blocked.openTrust')}
        </button>
      )}
      {onOpenChecks && isChecksMissing(serverError) && (
        <button type="button" className="sh-btn" onClick={onOpenChecks}>{t('error.openChecks')}</button>
      )}
      {onOpenWorkflowTrust && (blocked === 'workflowUntrusted' || blocked === 'workflowUnconfirmed' || needsWorkflowTrust(serverError)) && (
        <button type="button" className="sh-btn" onClick={onOpenWorkflowTrust}>{t('blocked.openWorkflowTrust')}</button>
      )}
      <button type="button" className="sh-btn" onClick={onCancel}>
        {t('actions.cancel')}
      </button>
      {/* aria-disabled thay cho disabled: nút vẫn nhận focus và đọc được lý do (NFR-09). */}
      <button type="submit" className="sh-btn sh-btn-primary ns-start" aria-disabled={blocked !== null} aria-describedby={explained ? id : undefined} aria-keyshortcuts={isChat ? 'Enter Control+Enter' : 'Control+Enter'}>
        {t('actions.start')} <kbd>{isChat ? t('actions.startKeyChat') : t('actions.startKey')}</kbd>
      </button>
    </div>
  );
}
