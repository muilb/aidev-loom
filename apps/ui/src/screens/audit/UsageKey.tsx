// Tên hiển thị của khoá nhóm trong báo cáo usage (F13 R7, T-13-17). Engine trả khoá (id project, `<nguồn>:<id>`, ngày); tên
// project / workflow là chữ của repo nên hiện như dữ liệu (`visibleName`, `<bdi>`).
import type { UsageGroupBy } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useProjectList } from '../../shell/screen-project/useScreenProject.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { localDay } from './filter.ts';
import { parseWorkflowKey } from './usage-model.ts';
import type { UsageFormats } from './useUsageFormats.ts';

/** `''` = session không thuộc project. Chưa đọc được danh sách project → hiện id; đọc được mà không có → project đã gỡ. */
function ProjectKey({ id }: { id: string }) {
  const { t } = useTranslation('f13');
  const projects = useProjectList();
  if (id === '') return <>{t('f16:needsYou.projectState.none')}</>;
  const p = projects?.find((x) => x.id === id);
  if (!p) {
    return (
      <>
        {projects && `${t('f16:needsYou.projectState.removed')} `}
        <code>{visibleName(id)}</code>
      </>
    );
  }
  // Hai project cùng tên: thêm đường dẫn, nếu không thì hai dòng trông như nhau.
  const same = projects?.some((x) => x.id !== id && x.name === p.name);
  return (
    <>
      <bdi>{visibleName(p.name)}</bdi>
      {same && <bdi className="au-usage-sub">{visibleName(p.path)}</bdi>}
    </>
  );
}

function WorkflowName({ value }: { value: string }) {
  const { t } = useTranslation('f13');
  const k = parseWorkflowKey(value);
  if (k.kind === 'none') return <>{t('usage.key.noWorkflow')}</>;
  if (k.kind === 'raw') return <code>{visibleName(k.key)}</code>;
  return (
    <>
      <bdi>{visibleName(k.id)}</bdi>
      <span className="au-usage-sub">
        {k.kind === 'app' ? (
          t(`f02:source.${k.source}`)
        ) : (
          <>
            {t('usage.key.ofProject')} <ProjectKey id={k.projectId} />
          </>
        )}
      </span>
    </>
  );
}

export function UsageKey({ groupBy, value, fmt }: { groupBy: UsageGroupBy; value: string; fmt: UsageFormats }) {
  const { t } = useTranslation('f12');
  if (groupBy === 'project') return <ProjectKey id={value} />;
  if (groupBy === 'workflow') return <WorkflowName value={value} />;
  if (groupBy === 'provider') return <>{t(`provider.${value}`, { keySeparator: false, defaultValue: visibleName(value) })}</>;
  const at = localDay(value);
  return at === undefined ? <code>{visibleName(value)}</code> : <time dateTime={value}>{fmt.day(at)}</time>;
}
