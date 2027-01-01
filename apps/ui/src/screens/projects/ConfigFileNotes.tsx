// Lưu ý về một file cấu hình của nhóm, dùng chung cho các tab đọc file đó (F12 R2, AC-12-13, AC-12-54; T-05-67): có cả `.yaml` lẫn `.yml` thì nói
// đang dùng file nào; có thay đổi chưa commit thì nói chưa có hiệu lực.
import type { ConfigFile } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { type ConfigFiles, configFileView } from './config-file-model.ts';

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export function ConfigFileNotes({ config, file }: { config: ConfigFiles | undefined; file: ConfigFile }) {
  const { t } = useTranslation('f12');
  const { doubled, uncommitted } = configFileView(config, file);
  return (
    <>
      {doubled.map(({ path, ignored, team }) => (
        <p key={String(team)} className="pj-warn" role="note">
          <code>{ignored}</code>
          {team && ` (${t('projects.security.guards.source.team')})`}: {t('f05:skipped.yml_extension', { used: nameOf(path) })}
        </p>
      ))}
      {uncommitted.map((path) => (
        <p key={path} className="pj-warn" role="note">
          <strong>{t('projects.security.uncommitted')}</strong> {t('projects.security.uncommittedHint', { file: path })}
        </p>
      ))}
    </>
  );
}
