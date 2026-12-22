// Định dạng ngày / dung lượng / thời lượng theo locale (NFR-10) cho tab Repo lớn (T-12-32).
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';

export function useCleanupFormats() {
  const { i18n } = useTranslation('f12');
  const loc = intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi');
  const date = new Intl.DateTimeFormat(loc, { dateStyle: 'medium', timeStyle: 'short' });
  const size = (b: number) => {
    const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
    let i = 0;
    let v = b;
    while (v >= 1024 && i < units.length - 1) [v, i] = [v / 1024, i + 1];
    return new Intl.NumberFormat(loc, { style: 'unit', unit: units[i], unitDisplay: 'short', maximumFractionDigits: 1 }).format(v);
  };
  /** Thời gian tạo worktree (`durationMs` của `workspace_created`): dưới 1 giây hiện mili giây, còn lại giây lẻ 1 chữ số. */
  const duration = (ms: number) =>
    ms < 1000
      ? new Intl.NumberFormat(loc, { style: 'unit', unit: 'millisecond', unitDisplay: 'short' }).format(ms)
      : new Intl.NumberFormat(loc, { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 1 }).format(ms / 1000);
  return { date: (ms: number) => date.format(ms), size, duration };
}
