// Chuỗi giao diện đi kèm app. Dev và test nạp thẳng từng tệp JSON ở đây; bản build thay cả module này bằng dạng gộp
// (`packLocales` trong vite-bundle.ts, T-16-36). Giữ đúng một export `bundledResources`.
import type { Resource } from 'i18next';
import { buildResources } from './resources.ts';

export const bundledResources: Resource = buildResources(import.meta.glob<{ default: unknown }>('../locales/*/*.json', { eager: true }));
