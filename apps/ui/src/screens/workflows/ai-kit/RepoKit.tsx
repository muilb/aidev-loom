// Chọn file của kit trong repo theo thư mục (F05 R14, AC-05-31; T-05-54). Quá trần thì báo số, không tự bỏ bớt.
import { type RepoSource, WORKFLOW_KIT_LIST_LIMITS } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../../i18n/useLocale.ts';
import { visibleCode } from '../../sessions/common/visibleText.ts';
import { groupByFolder, type KitGroup } from './kit-groups.ts';

interface Picking {
  picked: ReadonlySet<string>;
  onPick(paths: ReadonlySet<string>): void;
}

function Group({ group: { dir, files }, picked, onPick }: Picking & { group: KitGroup }) {
  const { t } = useTranslation('f05');
  const on = files.filter((f) => picked.has(f.path)).length;
  const set = (paths: readonly string[], add: boolean) => {
    const next = new Set(picked);
    for (const p of paths) next[add ? 'add' : 'delete'](p);
    onPick(next);
  };
  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={on === files.length}
          ref={(el) => {
            if (el) el.indeterminate = on > 0 && on < files.length;
          }}
          onChange={() => set(files.map((f) => f.path), on < files.length)}
        />
        <span>{dir === '' ? t('aiKit.root') : visibleCode(dir)}</span>
      </label>
      <details>
        <summary>{t('aiKit.inGroup', { on, count: files.length })}</summary>
        {files.map(({ path }) => (
          <label key={path}>
            <input type="checkbox" checked={picked.has(path)} onChange={() => set([path], !picked.has(path))} />
            <span>{visibleCode(path.slice(dir === '' ? 0 : dir.length + 1))}</span>
          </label>
        ))}
      </details>
    </li>
  );
}

export function RepoKit({ files, left, ...picking }: Picking & { files: readonly RepoSource[]; left: number }) {
  const { t } = useTranslation('f05');
  const locale = useLocale();
  const count = picking.picked.size;
  const max = WORKFLOW_KIT_LIST_LIMITS.files;
  if (files.length === 0) return <p className="sh-hint">{t('aiKit.empty')}</p>;
  return (
    <>
      <p role="status" className={count > max ? 'sh-error-line' : undefined}>
        {t(count > max ? 'aiKit.over' : 'aiKit.picked', { count, n: count.toLocaleString(locale), max })}
      </p>
      <ul className="wf-aikit-groups" aria-label={t('aiKit.groups')}>
        {groupByFolder(files).map((g) => (
          <Group key={g.dir} group={g} {...picking} />
        ))}
      </ul>
      {left > 0 && <p className="sh-warn-line">⚠ {t('aiKit.left', { count: left, n: left.toLocaleString(locale) })}</p>}
    </>
  );
}
