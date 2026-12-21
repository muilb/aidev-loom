// Thời lượng "3 giờ" / "3 時間" theo locale (NFR-10), làm tròn xuống một đơn vị.
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';

const UNITS = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
] as const;

/** `null` = dưới 1 phút (gồm cả số âm do đồng hồ của màn chậm hơn lúc tạo). */
export function formatDuration(ms: number, lng: string): string | null {
  for (const [unit, size] of UNITS) {
    if (ms >= size) {
      return new Intl.NumberFormat(intlLocale(isLanguage(lng) ? lng : 'vi'), { style: 'unit', unit, unitDisplay: 'long' }).format(Math.floor(ms / size));
    }
  }
  return null;
}

/** Thời điểm hạn: ngày + giờ, không giây. */
export function formatDeadline(at: number, lng: string): string {
  return new Intl.DateTimeFormat(intlLocale(isLanguage(lng) ? lng : 'vi'), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(at));
}
