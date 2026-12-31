// Nhắc ở tab Tổng quan (F12 R3, T-12-69): project thêm lúc remote không trả lời, sau đó remote cho biết branch mặc định khác.
import type { Project } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { visibleName } from '../../components/visibleText.ts';
import { useProjectCommand } from './hooks.ts';

export function BaseNotice({ project, suggested }: { project: Project; suggested: string }) {
  const { t } = useTranslation('f12');
  const update = useProjectCommand('project.update');
  const refetch = useProjectCommand('project.fetch');
  const { id: projectId, baseBranch } = project;
  const choose = (branch: string) => (
    <button
      type="button"
      className="sh-btn"
      disabled={update.isPending}
      // Đổi xong thì fetch luôn branch mới; lỗi thì ghi chú "base có thể cũ" hiện ra. `mutateAsync` vì khung này mất ngay khi đã chọn.
      onClick={() => void update.mutateAsync({ projectId, baseBranch: branch }).then(() => branch === suggested && refetch.mutate({ projectId }), () => undefined)}
    >
      {t(branch === suggested ? 'projects.baseNotice.switch' : 'projects.baseNotice.keep', { branch: visibleName(branch) })}
    </button>
  );
  return (
    <section className="sh-card pj-card-head" aria-label={t('projects.overview.baseBranch')}>
      <div>
        <strong className="pj-warn">
          <span aria-hidden="true">{t('projects.warnIcon')}</span> <span>{t('projects.baseNotice.title', { suggested: visibleName(suggested), current: baseBranch === null ? baseBranch : visibleName(baseBranch) })}</span>
        </strong>
        <p className="sh-hint">{t('projects.baseNotice.why')}</p>
        {update.isError && <p className="pj-error">{t('projects.saveError', { code: toApiError(update.error).code })}</p>}
      </div>
      <div>
        {choose(suggested)} {baseBranch !== null && choose(baseBranch)}
      </div>
    </section>
  );
}
