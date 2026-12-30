// Màn tin cậy workflow của project (F12 R2d, INV-21, INV-10; plan F05 §11.4 S3; T-05-13): đọc `workflow.trustInfo` ở đúng base
// session sẽ dùng, bấm Tin cậy → `workflow.trust` gửi lại đúng `configSha` và mã nội dung đang hiện (`workflowTrustFiles`).
// Phải đánh dấu "đã đọc" cho đúng bản đang hiện; bản đổi trong lúc xem (đọc lại, hoặc engine trả `workflow_changed`) thì dấu cũ
// mất hiệu lực. Không có `<form>`, không `autoFocus`: Enter không tin cậy hộ.
import { WORKFLOW_CHANGED, workflowTrustFiles, type SessionBase, type WorkflowTrustInfo } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { TrustContent } from './TrustContent.tsx';
import './workflow-trust.css';

export interface WorkflowTrustTarget {
  /** `user` = xác nhận workflow của người dùng sửa ngoài app (F05 R2b); vắng = workflow của project. */
  source?: 'user' | undefined;
  /** Chỉ vắng được khi `source` là `user`: session không có project. */
  projectId?: string | undefined;
  id: string;
  /** Base đã chọn ở hộp thoại; vắng = base mặc định, như `session.create`. */
  base?: SessionBase | undefined;
}

export interface WorkflowTrustPanelProps {
  target: WorkflowTrustTarget;
  onDone(): void;
  onBack(): void;
}

type Files = NonNullable<ReturnType<typeof workflowTrustFiles>>;

/** Bản đang hiện (commit + file + mã nội dung) và dấu "đã đọc" của đúng bản đó; bản đổi trong lúc xem → `changed`. */
function useReviewed(info: WorkflowTrustInfo | undefined) {
  const version = info ? JSON.stringify([info.configSha, workflowTrustFiles(info)]) : null;
  const [shown, setShown] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [read, setRead] = useState<string | null>(null);
  if (version !== null && version !== shown) {
    setShown(version);
    if (shown !== null) setChanged(true);
  }
  return { changed, isRead: version !== null && read === version, setRead: (on: boolean) => setRead(on ? version : null) };
}

export function WorkflowTrustPanel({ target, onDone, onBack }: WorkflowTrustPanelProps) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const qc = useQueryClient();
  const own = target.source === 'user';
  const input = { ...(own ? { source: 'user' as const } : {}), ...(target.projectId === undefined ? {} : { projectId: target.projectId }), id: target.id, ...(target.base ? { base: target.base } : {}) };
  const key = ['workflow.trustInfo', input] as const;
  const info = useQuery({ queryKey: key, queryFn: () => engine.call('workflow.trustInfo', input), staleTime: 0, gcTime: 0 });
  const reviewed = useReviewed(info.data);
  // Bản cùng `id` ở tầng dưới mà bản này sẽ thay (F05 R1). Chưa biết có hay không thì chưa cho bấm.
  const builtIns = useQuery(engineQuery(engine, 'workflow.list', own ? { includeShadowed: true } : {}));
  const replaced = builtIns.data?.items.find((w) => w.id === target.id && (own ? w.source === 'built-in' : w.source !== 'project'));
  const trust = useMutation({
    mutationFn: (v: { configSha: string | null; files: Files }) => engine.call('workflow.trust', { ...input, ...v }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['workflow.preview'] });
      onDone();
    },
    // Bản vừa đổi → đọc lại; bản mới hiện ra thì `changed` báo và dấu "đã đọc" cũ mất hiệu lực.
    onError: (err) => {
      if (toApiError(err).reason === WORKFLOW_CHANGED) void qc.invalidateQueries({ queryKey: key });
    },
  });
  const files = info.data ? workflowTrustFiles(info.data) : null;
  const trusted = info.data?.state === 'trusted';
  const ready = builtIns.isSuccess && info.isSuccess && !info.isFetching && !trust.isPending && files !== null && !trusted && reviewed.isRead;
  const error = trust.isError ? toApiError(trust.error) : null;
  const conflict = error?.reason === WORKFLOW_CHANGED;

  return (
    <div className="wt-panel">
      {info.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : info.isError ? (
        <p className="wt-error" role="alert">
          {t('projects.loadError', { code: toApiError(info.error).code })}
        </p>
      ) : (
        <TrustContent info={info.data} />
      )}
      {(conflict || reviewed.changed) && <p className="wt-error" role="alert">{t('workflowTrust.conflict')}</p>}
      {error && !conflict && <p className="wt-error" role="alert">{t('workflowTrust.failed', { code: error.code })}</p>}
      {info.isSuccess && trusted && <p role="status">{t('workflowTrust.trusted')}</p>}
      {info.isSuccess && !trusted && files === null && <p className="wt-error">{t('workflowTrust.notTrustable')}</p>}
      {builtIns.isError && <p className="wt-error" role="alert">{t('f05:list.loadFailed', { code: toApiError(builtIns.error).code })}</p>}
      {replaced && (
        <p className="wt-warn wt-replaces" role="note">
          ⚠ {t(own ? 'workflowTrust.replacesUser' : 'workflowTrust.replaces', { title: replaced.title, id: replaced.id, source: t(`f05:group.${replaced.source}`) })}
        </p>
      )}
      {info.isSuccess && !trusted && files !== null && (
        <label className="wt-check">
          <input type="checkbox" checked={reviewed.isRead} onChange={(e) => reviewed.setRead(e.target.checked)} /> {t('workflowTrust.read')}
        </label>
      )}
      <div className="wt-row">
        <button type="button" className="wt-primary" disabled={!ready} onClick={() => info.data && files && ready && trust.mutate({ configSha: info.data.configSha, files })}>
          {t('workflowTrust.trust')}
        </button>
        <button type="button" onClick={onBack}>
          {t('workflowTrust.back')}
        </button>
      </div>
    </div>
  );
}
