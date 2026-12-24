// Cắt phần thừa khỏi gói giao diện lúc `vite build` (T-16-36, trần ADR-015). Chỉ đổi cách đóng gói, không đổi hành vi:
// dev server và test dùng nguyên mã nguồn. Không import Node builtin (như vite.config.ts): đọc tệp qua `this.fs`.
import type { Plugin } from 'vite';
import { buildResources, type LocaleModules, packResources } from './src/i18n/resources.ts';

const BUNDLED_MODULE = /[\\/]src[\\/]i18n[\\/]bundled\.ts$/;
const REMARK_GFM = /[\\/]remark-gfm[\\/]lib[\\/]index\.js$/;
const GFM_STRINGIFY = 'gfmToMarkdown(settings)';

/**
 * Module của `@aidev/contracts` chỉ khai báo schema, hằng và hàm thuần: nạp module không gây tác dụng phụ, nên module mà
 * giao diện không dùng gì thì bỏ được. Package không khai `sideEffects`, nên nói ở đây cho riêng bản build này.
 */
export const pureModules = [{ test: /[\\/]packages[\\/]contracts[\\/]src[\\/]/, sideEffects: false }];

/** Thay `src/i18n/bundled.ts` bằng cây khoá dùng chung cho mọi ngôn ngữ (`packResources`) thay vì mỗi ngôn ngữ một bản khoá. */
export function packLocales(): Plugin {
  return {
    name: 'aidev-pack-locales',
    apply: 'build',
    enforce: 'pre',
    async load(id) {
      if (!BUNDLED_MODULE.test(id)) return null;
      const root = id.replace(/\\/g, '/').replace(/\/i18n\/bundled\.ts$/, '/locales');
      const modules: LocaleModules = {};
      for (const lang of await this.fs.readdir(root)) {
        for (const file of await this.fs.readdir(`${root}/${lang}`)) {
          const path = `${root}/${lang}/${file}`;
          if (!path.endsWith('.json')) continue;
          this.addWatchFile(path);
          modules[path] = { default: JSON.parse(await this.fs.readFile(path, { encoding: 'utf8' })) as unknown };
        }
      }
      return [
        "import { unpackResources } from './resources.ts';",
        `export const bundledResources = unpackResources(${JSON.stringify(packResources(buildResources(modules)))});`,
      ].join('\n');
    },
  };
}

/**
 * `remark-gfm` đăng ký cả chiều ngược cây → Markdown, chỉ `remark-stringify` đọc. Giao diện chỉ hiện Markdown
 * (`SafeMarkdown.tsx`), không viết lại ra Markdown, nên bỏ chiều đó cùng `mdast-util-to-markdown`. Bản mới của thư viện đổi
 * dòng này thì build dừng để người nâng phiên bản xem lại.
 */
export function readOnlyGfm(): Plugin {
  return {
    name: 'aidev-read-only-gfm',
    apply: 'build',
    transform(code, id) {
      if (!REMARK_GFM.test(id)) return null;
      if (!code.includes(GFM_STRINGIFY)) this.error(`remark-gfm không còn dòng ${GFM_STRINGIFY}: xem lại readOnlyGfm trong apps/ui/vite-bundle.ts`);
      return { code: code.replace(GFM_STRINGIFY, '{}'), map: null };
    },
  };
}
