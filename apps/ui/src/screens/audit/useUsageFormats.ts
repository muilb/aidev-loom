// Số, tiền, phần trăm, độ trễ và ngày của báo cáo usage theo locale (NFR-10).
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';

const CENT = 0.01;
const TENTH_PERCENT = 0.001;

export function useUsageFormats() {
  const { i18n } = useTranslation('f13');
  const loc = intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi');
  const count = new Intl.NumberFormat(loc);
  const money = new Intl.NumberFormat(loc, { style: 'currency', currency: 'USD' });
  const pct = new Intl.NumberFormat(loc, { style: 'percent', maximumFractionDigits: 1 });
  const milli = new Intl.NumberFormat(loc, { style: 'unit', unit: 'millisecond', unitDisplay: 'short' });
  const second = new Intl.NumberFormat(loc, { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 1 });
  const day = new Intl.DateTimeFormat(loc, { weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' });
  /** Có mà nhỏ hơn mức hiện được → "< mức", không hiện thành 0. */
  const atLeast = (f: Intl.NumberFormat, v: number, min: number) => (v > 0 && v < min ? `< ${f.format(min)}` : f.format(v));
  return {
    count: (n: number) => count.format(n),
    cost: (usd: number | null) => (usd === null ? '—' : atLeast(money, usd, CENT)),
    share: (v: number | null) => (v === null ? '—' : atLeast(pct, v, TENTH_PERCENT)),
    latency: (ms: number | null) => (ms === null ? '—' : ms < 1000 ? milli.format(ms) : second.format(ms / 1000)),
    day: (ms: number) => day.format(ms),
  };
}
export type UsageFormats = ReturnType<typeof useUsageFormats>;
