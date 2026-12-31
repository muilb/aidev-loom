// Chuỗi giao diện đi kèm app. Dev và test nạp thẳng từng tệp JSON ở đây; bản build thay cả module này (`splitLocales` trong
// vite-bundle.ts, T-16-36, T-05-64): `bundledResources` rỗng, `loadStrings` nạp tệp riêng của từng ngôn ngữ. Giữ đúng hai export này.
import type { Resource, ResourceLanguage } from 'i18next';
import { buildResources } from './resources.ts';

/** Chuỗi có sẵn ngay khi nạp module. */
export const bundledResources: Resource = buildResources(import.meta.glob<{ default: unknown }>('../locales/*/*.json', { eager: true }));

/** Mọi chuỗi của một ngôn ngữ. */
export function loadStrings(lng: string): Promise<ResourceLanguage> {
  return Promise.resolve(bundledResources[lng] ?? {});
}
