// Màn tin cậy (F12 R2, R2b; AC-12-37, AC-12-38) — dùng lúc thêm project và từ tab Tổng quan: đọc `project.trustInfo`
// (commit cấu hình, toàn bộ lệnh, hai hash), bấm Tin cậy → `project.trust` gửi lại đúng `configSha` + `commandsHash`
// đã hiện. Lệnh đổi trong lúc xem → engine trả `conflict` (không ghi đè hash cũ) → tải lại `trustInfo`, báo người dùng.
import type { TrustCommand } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useProjectCommand } from './hooks.ts';

const trustInfoKey = (projectId: string) => ['project.trustInfo', { projectId }] as const;

function CommandList({ files, commands }: { files: string[]; commands: TrustCommand[] }) {
  const { t } = useTranslation('f12');
  return (
    <>
      <h4>{t('projects.review.config')}</h4>
      {files.length === 0 ? (
        <p className="pj-hint">{t('projects.review.noConfig')}</p>
      ) : (
        <ul>
          {files.map((f) => (
            <li key={f}>
              <code>{f}</code>
            </li>
          ))}
        </ul>
      )}
      <h4>{t('projects.review.commands')}</h4>
      {commands.length === 0 ? (
        <p className="pj-hint">{t('projects.review.noCommands')}</p>
      ) : (
        <>
          <p className="pj-warn">{t('projects.review.commandsWarn')}</p>
          <ul className="pj-commands">
            {commands.map((c) => (
              <li key={`${c.kind}:${c.name}:${c.file}`}>
                {t(`projects.review.kind.${c.kind}`, { name: c.name })} <code>{c.run}</code> <span className="pj-hint">{c.file}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export interface TrustPanelProps {
  projectId: string;
  /** Tin cậy xong. */
  onDone(): void;
  /** Nút phụ: "Để sau" (lúc thêm) hoặc "Đóng" (tab Tổng quan). */
  secondary: { label: string; onClick(): void };
}

export function TrustPanel({ projectId, onDone, secondary }: TrustPanelProps) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const qc = useQueryClient();
  const info = useQuery({ queryKey: trustInfoKey(projectId), queryFn: () => engine.call('project.trustInfo', { projectId }) });
  const trust = useProjectCommand('project.trust');
  const conflict = trust.isError && toApiError(trust.error).code === 'conflict';

  function submit() {
    if (!info.data) return;
    const { configSha, commandsHash } = info.data;
    trust.mutate(
      { projectId, configSha, commandsHash },
      {
        onSuccess: () => {
          void qc.invalidateQueries({ queryKey: trustInfoKey(projectId) });
          onDone();
        },
        // AC-12-38: lệnh vừa đổi → đọc lại danh sách lệnh mới; người dùng xem lại rồi bấm lần nữa.
        onError: (err) => {
          if (toApiError(err).code === 'conflict') void qc.invalidateQueries({ queryKey: trustInfoKey(projectId) });
        },
      },
    );
  }

  return (
    <div className="pj-trust">
      {info.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : info.isError ? (
        <p className="pj-error" role="alert">
          {t('projects.loadError', { code: toApiError(info.error).code })}
        </p>
      ) : (
        <CommandList files={info.data.files} commands={info.data.commands} />
      )}
      {trust.isError && (
        <p className="pj-error" role="alert">
          {conflict ? t('projects.review.conflict') : t('projects.register.failed', { code: toApiError(trust.error).code })}
        </p>
      )}
      <div className="pj-row">
        <button type="button" className="pj-primary" disabled={!info.isSuccess || info.isFetching || trust.isPending} onClick={submit}>
          {t('projects.review.trust')}
        </button>
        <button type="button" onClick={secondary.onClick}>
          {secondary.label}
        </button>
      </div>
    </div>
  );
}
