// Nhắc ở tab Tổng quan (F10 R5): nơi lấy về hay nơi đẩy lên của `origin` lúc này khác địa chỉ project đã ghi nhận. PR bài học và xoá branch trên remote
// chờ người dùng xác nhận địa chỉ mới; session đã có mốc riêng vẫn đẩy như thường. Dùng cả khi repo thật sự chuyển địa chỉ.
import type { OriginAddresses, Project } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { visibleCode } from '../../components/visibleText.ts';
import { toApiError } from '../../engine/transport.ts';
import { useProjectCommand } from './hooks.ts';

function Addresses({ label, at }: { label: string; at: OriginAddresses }) {
  const { t } = useTranslation('f12');
  const rows = [...at.fetch.map((url) => ({ kind: 'fetch', url })), ...at.push.map((url) => ({ kind: 'push', url }))];
  return (
    <div>
      <strong>{label}</strong>
      <ul className="pj-origin-list">
        {rows.map(({ kind, url }, i) => (
          <li key={`${kind}-${i}`}>
            {t(`projects.originNotice.${kind}`)} <bdi><code>{visibleCode(url)}</code></bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function OriginNotice({ project, ask }: { project: Project; ask: NonNullable<Project['originToConfirm']> }) {
  const { t } = useTranslation('f12');
  const qc = useQueryClient();
  const confirm = useProjectCommand('project.confirmOrigin');
  const reason = confirm.isError ? toApiError(confirm.error).reason : undefined;
  // Thành công hay origin vừa đổi nữa đều đọc lại: engine đã ghi địa chỉ mới, khung hiện ngay để bấm lại.
  const reread = () => Promise.all(['projects.list', 'projects.health'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const onConfirm = () => void confirm.mutateAsync({ projectId: project.id, ...ask.now }).then(reread, reread);
  return (
    <section className="sh-card" aria-label={t('projects.originNotice.title')}>
      <strong className="pj-warn">
        <span aria-hidden="true">{t('projects.warnIcon')}</span> <span>{t('projects.originNotice.title')}</span>
      </strong>
      <p className="sh-hint">{t('projects.originNotice.why')}</p>
      <Addresses label={t('projects.originNotice.kept')} at={ask.kept} />
      <Addresses label={t('projects.originNotice.now')} at={ask.now} />
      <p className="sh-hint">{t('projects.originNotice.how')}</p>
      {confirm.isError && <p className="pj-error" role="alert">{reason === 'origin_changed' ? t('projects.originNotice.changedAgain') : t('projects.saveError', { code: toApiError(confirm.error).code })}</p>}
      <button type="button" className="sh-btn" disabled={confirm.isPending} onClick={onConfirm}>
        {t('projects.originNotice.confirm')}
      </button>
    </section>
  );
}
