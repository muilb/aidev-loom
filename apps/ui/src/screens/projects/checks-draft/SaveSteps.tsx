// Đưa bản nháp vào repo (F08 R16, AC-08-17; T-08-33): nút lưu vào thư mục repo, rồi ba việc còn lại của người dùng.
// App chỉ tạo một file khi được bấm; không ghi đè, không commit, không push.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { Card } from '../Card.tsx';
import { useTrialRun } from './useTrialRun.ts';

/** Engine nêu rõ vì sao không ghi (T-08-30); lý do khác thì hiện mã lỗi. */
const REFUSED = ['checks_exists', 'checks_dir_linked', 'draft_invalid'] as const;

/** `yaml`: bản nháp đã kiểm xong và dùng được; `null` = chưa. `onSaved` chạy khi tab đã đọc lại và thấy file. */
export function SaveDraft({ projectId, yaml, onSaved }: { projectId: string; yaml: string | null; onSaved(): void }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const qc = useQueryClient();
  // Lưu xong thì thẻ bản nháp biến mất, kéo theo nút Dừng: chờ Chạy thử kết thúc.
  const { running } = useTrialRun(projectId);
  const reread = () => qc.invalidateQueries({ queryKey: ['project.checks', { projectId }] });
  const save = useMutation({
    mutationFn: (text: string) => engine.call('project.writeChecksDraft', { projectId, yaml: text }),
    onSuccess: () => reread().then(onSaved),
    onError: (e) => void (toApiError(e).code === 'conflict' && reread()),
  });
  const error = save.isError ? toApiError(save.error) : null;
  const refused = REFUSED.find((r) => r === error?.reason);
  return (
    <div className="pj-trial">
      <button type="button" className="sh-btn sh-btn-primary" disabled={yaml === null || running || save.isPending} onClick={() => yaml !== null && save.mutate(yaml)}>
        {t('projects.checks.save.button')}
      </button>
      <p role={error ? 'alert' : 'status'} className={error ? 'pj-error' : 'sh-hint'}>
        {!error ? t(save.isPending ? 'projects.checks.save.saving' : 'projects.checks.save.hint') : refused ? t(`projects.checks.save.refused.${refused}`) : t('projects.checks.save.error', { code: error.code })}
      </p>
    </div>
  );
}

/** File đã ở thư mục repo mà commit cấu hình chưa có. `focus`: vừa lưu xong, nút đã bấm không còn trên màn. */
export function NextSteps({ focus, onOpenOverview }: { focus: boolean; onOpenOverview(): void }) {
  const { t } = useTranslation('f12');
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) body.current?.focus();
  }, [focus]);
  return (
    <Card title={t('projects.checks.steps.title')}>
      <div ref={body} tabIndex={-1}>
        <p>{t('projects.checks.steps.intro')}</p>
        <ol aria-label={t('projects.checks.steps.title')}>
          <li>{t('projects.checks.steps.commit')}</li>
          <li>{t('projects.checks.steps.base')}</li>
          <li>
            {t('projects.checks.steps.fetch')}{' '}
            <button type="button" className="sh-btn" onClick={onOpenOverview}>{t('projects.checks.openOverview')}</button>
          </li>
        </ol>
        <p className="sh-hint">{t('projects.checks.steps.trust')}</p>
        <p className="sh-hint">{t('projects.checks.steps.local')}</p>
      </div>
    </Card>
  );
}
