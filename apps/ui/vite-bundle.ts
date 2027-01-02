// Cắt phần thừa khỏi gói giao diện lúc `vite build` (T-16-36, trần ADR-015). Chỉ đổi cách đóng gói, không đổi hành vi:
// dev server và test dùng nguyên mã nguồn. Không import Node builtin (như vite.config.ts): đọc tệp qua `this.fs`.
import type { Plugin } from 'vite';
import { buildResources, type LocaleModules, packKeys, splitResources } from './src/i18n/resources.ts';

const BUNDLED_MODULE = /[\\/]src[\\/]i18n[\\/]bundled\.ts$/;
/** Module ảo chứa chữ của một ngôn ngữ. */
const TEXTS = 'aidev-strings-';
const REMARK_GFM = /[\\/]remark-gfm[\\/]lib[\\/]index\.js$/;
const GFM_STRINGIFY = 'gfmToMarkdown(settings)';
const CONTRACTS = /[\\/]packages[\\/]contracts[\\/]src[\\/]/;
const ZOD_JSON_SCHEMA = /[\\/]zod[\\/]v4[\\/]core[\\/](?:json-schema-processors|to-json-schema)\.js$/;
const SVG_NAMES = /[\\/]property-information[\\/]lib[\\/]svg\.js$/;

/**
 * Module của `@aidev/contracts` chỉ khai báo schema, hằng và hàm thuần: nạp module không gây tác dụng phụ, nên module mà
 * giao diện không dùng gì thì bỏ được. Package không khai `sideEffects`, nên nói ở đây cho riêng bản build này.
 */
export const pureModules = [{ test: CONTRACTS, sideEffects: false }];

/**
 * Cùng lý do với `pureModules`, áp cho từng khai báo: bundler không biết `z.strictObject({…}).refine(…)` là thuần nên giữ mọi schema của
 * một module chỉ vì giao diện dùng một hằng trong đó. Gói phần khởi tạo vào hàm có dấu `@__PURE__` thì khai báo không ai dùng bị bỏ.
 * Quy ước đi kèm: khai báo ở contracts không có tác dụng phụ (ghi ở đầu `packages/contracts/src/index.ts`).
 */
export function pureContracts(): Plugin {
  return {
    name: 'aidev-pure-contracts',
    apply: 'build',
    transform(code, id) {
      if (!CONTRACTS.test(id)) return null;
      let out = '';
      let at = 0;
      for (const node of this.parse(code).body) {
        const declared = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
        if (declared?.type !== 'VariableDeclaration') continue;
        for (const { init } of declared.declarations) {
          if (!init || init.type === 'Literal' || init.type === 'ArrowFunctionExpression') continue;
          out += `${code.slice(at, init.start)}/* @__PURE__ */ (() => (${code.slice(init.start, init.end)}))()`;
          at = init.end;
        }
      }
      return { code: out + code.slice(at), map: null };
    },
  };
}

/** Thay `src/i18n/bundled.ts`: cây khoá dùng chung nằm trong gói, chữ của mỗi ngôn ngữ là một tệp chỉ nạp khi cần (T-05-64). */
export function splitLocales(): Plugin {
  let texts: Record<string, string> = {};
  return {
    name: 'aidev-split-locales',
    apply: 'build',
    enforce: 'pre',
    resolveId: (id) => (id.startsWith(TEXTS) ? `\0${id}` : null),
    async load(id) {
      if (id.startsWith(`\0${TEXTS}`)) return `export default ${JSON.stringify(texts[id.slice(TEXTS.length + 1)])};`;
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
      const split = splitResources(buildResources(modules));
      texts = split.texts;
      const loaders = Object.keys(texts).map((lang) => `${lang}: () => import('${TEXTS}${lang}')`);
      return [
        "import { joinStrings } from './resources.ts';",
        `const texts = { ${loaders.join(', ')} };`,
        `const keys = ${JSON.stringify(packKeys(split.keys))};`,
        'export const bundledResources = {};',
        `export const loadStrings = async (lng) => joinStrings(keys, ${JSON.stringify(split.sep)}, (await texts[lng]()).default);`,
      ].join('\n');
    },
  };
}

/**
 * Hai phần thư viện mà giao diện không gọi nhưng bundler không tự bỏ được:
 * - sinh JSON Schema của zod: mỗi schema gắn sẵn hàm này; chỉ engine dùng (`workflow.schema`). Gọi trong bản build thì ném lỗi, và mã của
 *   app có gọi thì build dừng;
 * - bảng thuộc tính SVG của phần hiện Markdown: `SafeMarkdown` không nhận HTML thô nên không có thẻ `svg`.
 * Thư viện đổi cách viết thì build dừng để người nâng phiên bản xem lại.
 */
export function dropUnusedParts(): Plugin {
  return {
    name: 'aidev-drop-unused-parts',
    apply: 'build',
    transform(code, id) {
      if (SVG_NAMES.test(id)) {
        if (!/export const svg = create\(/.test(code)) this.error('property-information đổi lib/svg.js: xem lại dropUnusedParts trong apps/ui/vite-bundle.ts');
        return { code: "import { create } from './util/create.js';\nexport const svg = create({ properties: {}, space: 'svg' });", map: null };
      }
      if (!ZOD_JSON_SCHEMA.test(id)) return null;
      const names = [...code.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1] ?? '');
      if (!names.some((n) => n === 'toJSONSchema' || n === 'createToJSONSchemaMethod')) this.error('zod đổi phần sinh JSON Schema: xem lại dropUnusedParts trong apps/ui/vite-bundle.ts');
      const stub = (n: string): string => `export const ${n} = ${n.startsWith('create') ? '() => unused' : 'unused'};`;
      return { code: ["const unused = () => { throw new Error('JSON Schema is not in the UI bundle'); };", ...names.map(stub)].join('\n'), map: null };
    },
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, { code }] of Object.entries(chunk.modules)) {
          if (!id.includes('node_modules') && code?.includes('toJSONSchema(')) this.error(`${id} gọi toJSONSchema, phần này không có trong gói giao diện (dropUnusedParts)`);
        }
      }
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

const REACT_MODULES = ['react', 'react/jsx-runtime'];
/** Đuôi `?…` sau đường dẫn thật, như plugin CommonJS: bước gom giấy phép (`scripts/lib/licenses.ts`) đọc thư mục gói từ tên module. */
const DIRECT = '?aidev-direct-react';

/**
 * React là CommonJS, nên mỗi chỗ gọi trong bản build thành `(0,q.jsx)(…)`, gần sáu nghìn chỗ. Module trung gian này đưa từng hàm ra thành một
 * `export`, để chỗ gọi chỉ còn một tên ngắn (T-05-41). Danh sách tên đọc từ chính bản React sẽ vào gói; React đổi cách viết, hoặc mã của app
 * import một tên không có, thì build dừng. `require('react')` của thư viện CommonJS vẫn tới thẳng React; hai đường dùng chung một bản.
 */
export function directReact(): Plugin {
  return {
    name: 'aidev-direct-react',
    apply: 'build',
    enforce: 'pre',
    async resolveId(source, importer, { kind }) {
      if (!REACT_MODULES.includes(source) || kind === 'require-call' || importer?.endsWith(DIRECT)) return null;
      const real = await this.resolve(source, importer, { skipSelf: true });
      return real && { id: `\0${real.id}${DIRECT}`, moduleSideEffects: false };
    },
    async load(id) {
      if (!id.endsWith(DIRECT)) return null;
      const file = id.slice(1, -DIRECT.length);
      const inner = /require\(['"]\.\/(cjs\/[\w.-]+\.production\.js)['"]\)/.exec(await this.fs.readFile(file, { encoding: 'utf8' }))?.[1];
      const code = inner ? await this.fs.readFile(file.replace(/[^\\/]+$/, inner), { encoding: 'utf8' }) : '';
      const names = [...code.matchAll(/^exports\.(\w+) =/gm)].map((m) => m[1] ?? '');
      if (names.length === 0) this.error(`${file} đổi cách viết: xem lại directReact trong apps/ui/vite-bundle.ts`);
      return [`import R from ${JSON.stringify(file)};`, 'export default R;', ...names.map((n) => `export const ${n} = /* @__PURE__ */ (() => R.${n})();`)].join('\n');
    },
  };
}
