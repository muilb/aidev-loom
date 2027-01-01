// File cấu hình của nhóm đặt đuôi `.yml` không có hiệu lực (F12 R3; T-05-67): app chỉ đọc `.yaml`, nên nói rõ thay vì để luật im lặng mất tác dụng.
import type { ProjectConfigOutput } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useProjectConfig } from './hooks.ts';
import { CONFIG_FILES, fileState } from './security-model.ts';

/** `path`: file `.yaml` mà app đọc. `files` chỉ có file ở commit cấu hình và file chưa commit, không có file chỉ nằm ở bản nhóm trên remote. */
export function WrongExtension({ files, path, className = 'pj-warn' }: { files: ProjectConfigOutput['files'] | undefined; path: string; className?: string }) {
  const { t } = useTranslation('f12');
  const wrong = path.replace(/\.yaml$/, '.yml');
  if (files === undefined || fileState(files, wrong) === 'absent') return null;
  return (
    <p className={className} role="note">
      {t(fileState(files, path) === 'absent' ? 'projects.security.wrongExtension.rename' : 'projects.security.wrongExtension.both', { wrong, file: path })}
    </p>
  );
}

/** Cả năm file một lượt, ở hộp Session mới. Chỉ báo, không chặn tạo session; chưa đọc được cấu hình thì cổng tạo session tự báo. */
export function WrongExtensions({ projectId }: { projectId: string }) {
  const { data } = useProjectConfig(projectId);
  return CONFIG_FILES.map((path) => <WrongExtension key={path} files={data?.files} path={path} className="ns-warn" />);
}
