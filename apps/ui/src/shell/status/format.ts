// Hàm thuần cho thanh trạng thái (F16 R7): provider đang chờ 429, thời gian tương đối theo locale (NFR-10).
import type { ProviderStatus, SlotsTopicEvent } from '@aidev/contracts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';

export interface RateLimitInfo {
  provider: string;
  /** Giây còn phải chờ (làm tròn lên, ≥ 1). */
  seconds: number;
}

/** Hạn chờ 429 theo provider: ưu tiên topic `slots` (mới nhất), thiếu thì từ `providers.status`. */
function untilByProvider(slots: SlotsTopicEvent | null, providers: readonly ProviderStatus[]): Map<string, number | null> {
  const m = new Map<string, number | null>();
  for (const p of providers) m.set(p.manifest.id, p.rateLimitedUntil);
  for (const p of slots?.providers ?? []) m.set(p.provider, p.rateLimitedUntil);
  return m;
}

export function hasRateLimit(slots: SlotsTopicEvent | null, providers: readonly ProviderStatus[]): boolean {
  return [...untilByProvider(slots, providers).values()].some((v) => v !== null);
}

/** Provider còn đang chờ 429 tại `now` (chỉ hiện khi có — F16 R7). */
export function rateLimited(slots: SlotsTopicEvent | null, providers: readonly ProviderStatus[], now: number): RateLimitInfo[] {
  const out: RateLimitInfo[] = [];
  for (const [provider, until] of untilByProvider(slots, providers)) {
    if (until === null) continue;
    const ms = until - now;
    if (Number.isFinite(ms) && ms > 0) out.push({ provider, seconds: Math.ceil(ms / 1000) });
  }
  return out;
}

const UNITS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "2 phút trước" / "2 分前" theo ngôn ngữ giao diện. Dưới 1 phút → "bây giờ". */
export function relativeAgo(at: number, now: number, lng: string): string {
  const fmt = new Intl.RelativeTimeFormat(intlLocale(isLanguage(lng) ? lng : 'vi'), { numeric: 'auto' });
  const diff = at - now;
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return fmt.format(Math.round(diff / ms), unit);
  }
  return fmt.format(0, 'second');
}
