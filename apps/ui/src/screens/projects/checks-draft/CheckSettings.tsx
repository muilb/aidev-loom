// Thiết lập khai trong `checks.yaml`, hiện cho người đọc: bảng check ở tab Checks (F12 R23) và hộp xác nhận chạy thử (F08 R15).
import type { CheckDef, ChecksFileView } from '@aidev/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';

/** `setup`: chỉ thời gian tối đa áp cho lệnh chuẩn bị; ba thiết lập còn lại là của cả check, hiện ở lệnh chạy. */
export function CheckOptions({ def, setup = false, label }: { def: Omit<CheckDef, 'setup'>; setup?: boolean; label?: string }) {
  const { t } = useTranslation('f12');
  return (
    <ul className="pj-ck-list" aria-label={label}>
      <li>{t('projects.checks.timeout', { sec: def.timeoutSec })}</li>
      {!setup && def.continueOnFail && <li>{t('projects.checks.continueOnFail')}</li>}
      {!setup && def.retryOnFlaky > 0 && <li>{t('projects.checks.retryOnFlaky', { count: def.retryOnFlaky })}</li>}
      {!setup && def.exclusive !== undefined && <li>{t('projects.checks.exclusive', { group: def.exclusive })}</li>}
    </ul>
  );
}

function CacheRow({ label, hint, none, items }: { label: string; hint: string; none: string; items: readonly { key: string; node: ReactNode }[] }) {
  return (
    <div className="pj-field">
      <dt>{label}</dt>
      <dd>
        {items.length === 0 ? (
          none
        ) : (
          <>
            <ul className="pj-ck-list" aria-label={label}>
              {items.map((x) => (
                <li key={x.key}>{x.node}</li>
              ))}
            </ul>
            <p className="sh-hint">{hint}</p>
          </>
        )}
      </dd>
    </div>
  );
}

/** Biến môi trường mà `shared_cache` đặt, và thư mục giữ lại (F08 R1b). */
export function CacheSettings({ file: data }: { file: Pick<ChecksFileView, 'sharedCache' | 'cacheDirs'> }) {
  const { t } = useTranslation('f12');
  const shared = Object.entries(data.sharedCache).map(([env, dir]) => ({
    key: env,
    node: (
      <>
        <code>{env}</code> → <code>{t('projects.checks.cachePath', { dir })}</code>
      </>
    ),
  }));
  const dirs = data.cacheDirs.map((d) => ({
    key: d,
    node: (
      <code>
        <bdi>{visibleName(d)}</bdi>
      </code>
    ),
  }));
  return (
    <dl className="pj-rows">
      <CacheRow label={t('projects.checks.sharedCache')} hint={t('projects.checks.sharedCacheHint')} none={t('projects.checks.noSharedCache')} items={shared} />
      <CacheRow label={t('projects.checks.cacheDirs')} hint={t('projects.checks.cacheDirsHint')} none={t('projects.checks.noCacheDirs')} items={dirs} />
    </dl>
  );
}
