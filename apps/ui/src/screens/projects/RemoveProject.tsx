// Gỡ project khỏi app (F12 R3): không xoá repo / worktree; hỏi lại trước khi gỡ, báo khi còn thay đổi chưa lưu ở cửa sổ này
// hoặc ở cửa sổ khác: từ cửa sổ chính là cửa sổ riêng của project, từ cửa sổ riêng là cửa sổ chính (R25, T-12-57). Engine từ chối gỡ → lý do hiện ngay trong hộp, hộp vẫn mở (T-12-58);
// `audit_unavailable` thì khung app tự mở Settings › Bảo mật (`useAuditKey`); ở cửa sổ riêng hộp vẫn còn nên có câu riêng.
import type { Project } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useShell } from '../../shell/context.tsx';
import { useDraftsIn, useDraftStore } from '../../shell/drafts.ts';
import { useOtherWindowDrafts } from '../../shell/window-bridge.ts';
import { Card } from './Card.tsx';
import { useProjectCommand } from './hooks.ts';

export function RemoveProject({ project, onRemoved }: { project: Project; onRemoved(): void }) {
  const { t } = useTranslation('f12');
  const remove = useProjectCommand('project.remove');
  const [confirming, setConfirming] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drafts = useDraftStore();
  const prefix = `projects/${project.id}`;
  const unsaved = useDraftsIn(prefix) > 0;
  const { windowKind } = useShell();
  const unsavedElsewhere = useOtherWindowDrafts(project.id, confirming);
  const confirm = () =>
    remove.mutateAsync({ projectId: project.id }).then(
      () => {
        drafts.clear(prefix);
        // Đã qua chỗ khác lúc đang gỡ → không kéo người dùng về.
        if (box.current) onRemoved();
      },
      () => undefined, // lý do hiện trong hộp qua `remove.error`
    );
  const cancel = () => {
    remove.reset();
    setConfirming(false);
  };
  const code = remove.isError ? toApiError(remove.error).code : null;
  const gone = code === 'not_found';
  if (!confirming)
    return (
      <Card
        title={t('projects.remove.action')}
        actions={
          <button type="button" className="sh-btn pj-danger" onClick={() => setConfirming(true)}>
            {t('projects.remove.action')}
          </button>
        }
      >
        <p className="sh-hint">{t('projects.remove.hint')}</p>
      </Card>
    );
  return (
    <div ref={box} className="sh-card pj-confirm" role="group" aria-label={t('projects.remove.action')}>
      <p>{t('projects.remove.confirm', { name: project.name })}</p>
      {unsaved && <p className="pj-warn">{t('projects.remove.unsaved')}</p>}
      {unsavedElsewhere && (
        <p className="pj-warn" role="status">
          {windowKind === 'project' ? t('projects.remove.unsavedInMain') : t('projects.remove.unsavedInWindow')}
        </p>
      )}
      {code && (
        <p className="pj-error" role="alert">
          {gone ? t('projects.remove.gone') : code === 'audit_unavailable' ? t('projects.remove.noKey') : t('projects.remove.failed', { code })}
        </p>
      )}
      {!gone && (
        <button type="button" className="sh-btn pj-danger" disabled={remove.isPending} onClick={() => void confirm()}>
          {t('projects.remove.yes')}
        </button>
      )}
      {/* `key` đổi khi nút "Gỡ" mất: nút này dựng lại và nhận focus, bàn phím không bị rơi ra ngoài hộp. */}
      <button key={String(gone)} type="button" className="sh-btn" autoFocus onClick={cancel}>
        {t('projects.cancel')}
      </button>
    </div>
  );
}
