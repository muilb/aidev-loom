// @vitest-environment jsdom
// T-16-36: bản build cắt phần thừa (vite-bundle.ts) mà giao diện nhận đúng những gì mã nguồn đưa ra.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import type { Resource } from 'i18next';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { build, type Plugin, type Rolldown } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';
import { bundledResources } from '../src/i18n/bundled.ts';
import { packResources, unpackResources } from '../src/i18n/resources.ts';
import { SafeMarkdown } from '../src/screens/sessions/transcript/SafeMarkdown.tsx';
import { bundledPackages } from '../../../scripts/lib/licenses.ts';
import { directReact, dropUnusedParts, packLocales, pureContracts, pureModules, readOnlyGfm } from '../vite-bundle.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACTS = resolve(ROOT, '../../packages/contracts/src');

const MARKDOWN = [
  '# Tiêu đề', '| a | b |', '|:--|--:|', '| 1 | `x\\|y` |', '', '- [x] xong', '- [ ] chưa', '', 'bỏ ~~cũ~~ https://example.com và ghi chú[^1].',
  '', '[^1]: nội dung **đậm**', '', '<script>alert(1)</script>', '', '```ts', 'const a = 1;', '```',
].join('\n');

const ENTRY = '\0aidev-test-entry';
const ENTRY_CODE = `
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SafeMarkdown } from ${JSON.stringify(join(ROOT, 'src/screens/sessions/transcript/SafeMarkdown.tsx'))};
export { bundledResources } from ${JSON.stringify(join(ROOT, 'src/i18n/bundled.ts'))};
export { ContractSchema } from ${JSON.stringify(join(ROOT, '../../packages/contracts/src/aidev-test.ts'))};
export const render = (text) => renderToStaticMarkup(createElement(SafeMarkdown, { text }));
`;
/** Một module contracts giả: giao diện chỉ dùng `ContractSchema`. */
const CONTRACT_CODE = `
import { z } from 'zod';
const Part = z.string().min(2).describe('phan-duoc-dung');
export const ContractSchema = z.strictObject({ a: Part, b: z.number().int().optional() });
export const UnusedSchema = z.strictObject({ khoaKhongDung: Part }).refine((v) => v.khoaKhongDung !== '');
`;
const testEntry: Plugin = {
  name: 'test-entry',
  resolveId: (id) => (id.endsWith('aidev-test-entry') ? ENTRY : id.endsWith('aidev-test.ts') ? id : null),
  load: (id) => (id === ENTRY ? ENTRY_CODE : id.endsWith('aidev-test.ts') ? CONTRACT_CODE : null),
};

interface Built {
  bundledResources: Resource;
  render(text: string): string;
  ContractSchema: { safeParse(v: unknown): { success: boolean }; toJSONSchema(): unknown };
}

describe('T-16-36: gói giao diện bỏ phần thừa', () => {
  let code = '';
  let modules: string[] = [];
  let built: Built;

  beforeAll(async () => {
    const out = await build({
      root: ROOT,
      configFile: false,
      logLevel: 'error',
      plugins: [testEntry, directReact(), packLocales(), readOnlyGfm(), pureContracts(), dropUnusedParts()],
      define: { 'process.env.NODE_ENV': '"production"' },
      oxc: { jsx: { runtime: 'automatic', development: false } },
      // IIFE để chạy ngay trong jsdom, không ghi tệp tạm.
      build: { write: false, target: 'esnext', lib: { entry: 'aidev-test-entry', formats: ['iife'], name: 'aidevTestBundle', fileName: () => 'out.js' } },
    });
    const [chunk] = (out as Rolldown.RolldownOutput[])[0]?.output ?? [];
    code = chunk?.code ?? '';
    modules = chunk?.moduleIds ?? [];
    built = runInThisContext(`(() => { ${code}\nreturn aidevTestBundle; })()`) as Built;
  }, 60_000);

  it('NFR-10: chuỗi VI / JA trong bản build bằng đúng các tệp JSON', () => {
    expect(Object.keys(built.bundledResources).sort()).toEqual(['ja', 'vi']);
    expect(built.bundledResources).toEqual(bundledResources);
  });

  it('cây khoá chỉ có một bản trong gói', () => {
    expect(bundledResources['vi']?.['f16']).toHaveProperty('screen.needsYou');
    expect(code.match(/\bneedsYou\b["']?:\s*[`"']要対応.Cần bạn[`"']/g)).toHaveLength(1);
  });

  it('AC-03-08: Markdown của agent (bảng, việc cần làm, gạch, link, ghi chú, HTML thô) hiện như mã nguồn', () => {
    const html = built.render(MARKDOWN);
    expect(html).toBe(renderToStaticMarkup(createElement(SafeMarkdown, { text: MARKDOWN })));
    for (const part of ['<table>', 'type="checkbox"', '<del>cũ</del>', 'href="https://example.com"', '&lt;script&gt;']) expect(html).toContain(part);
  });

  it('T-05-40: SVG và HTML thô trong Markdown chỉ hiện như chữ, ở dòng riêng lẫn giữa câu', () => {
    const raw = ['<svg viewBox="0 0 9 9" onload="alert(1)"><path stroke-width="2" d="M0 0"/></svg>', '', 'giữa câu <svg><use href="#a"/></svg> và <b>đậm</b>'].join('\n');
    const html = built.render(raw);
    expect(html).toBe(renderToStaticMarkup(createElement(SafeMarkdown, { text: raw })));
    expect(html).toContain('&lt;svg viewBox=&quot;0 0 9 9&quot; onload=&quot;alert(1)&quot;&gt;');
    expect(html).not.toMatch(/<(?:svg|path|use|b)\b/);
  });

  it('không mang chiều cây → Markdown của remark-gfm', () => {
    expect(code.includes('Cannot serialize items with')).toBe(false); // không in cả gói ra khi đỏ
  });

  it('T-05-40: khai báo của contracts mà giao diện không dùng thì không vào gói; cái có dùng vẫn kiểm đúng', () => {
    expect([code.includes('phan-duoc-dung'), code.includes('khoaKhongDung')]).toEqual([true, false]);
    const ok = (v: unknown): boolean => built.ContractSchema.safeParse(v).success;
    expect([ok({ a: 'xy' }), ok({ a: 'xy', b: 1 }), ok({ a: 'x' }), ok({ a: 'xy', c: 1 })]).toEqual([true, true, false, false]);
  });

  it('T-05-40: gói không có phần sinh JSON Schema của zod và bảng thuộc tính SVG; gọi nhầm thì có lỗi rõ', () => {
    expect(code.includes('zoomAndPan')).toBe(false);
    expect(() => built.ContractSchema.toJSONSchema()).toThrow('JSON Schema is not in the UI bundle');
  });

  it('T-05-40: zod hay property-information đổi cách viết, hoặc mã của app gọi toJSONSchema → build dừng', () => {
    const plugin = dropUnusedParts();
    const self = { error: (m: string): never => { throw new Error(m); } };
    const run = (id: string): unknown => (plugin.transform as (this: unknown, c: string, i: string) => unknown).call(self, 'export default 1', id);
    expect(() => run('C:\\x\\zod\\v4\\core\\to-json-schema.js')).toThrow(/zod/);
    expect(() => run('/x/property-information/lib/svg.js')).toThrow(/property-information/);
    expect(run('/x/khac.js')).toBeNull();
    const check = (id: string): unknown =>
      (plugin.generateBundle as (this: unknown, o: unknown, b: unknown) => unknown).call(self, {}, { 'a.js': { type: 'chunk', modules: { [id]: { code: 'z.toJSONSchema(s)' } } } });
    expect(() => check('/r/packages/contracts/src/a.ts')).toThrow(/a\.ts gọi toJSONSchema/);
    expect(check('/r/node_modules/zod/x.js')).toBeUndefined();
  });

  it('T-05-41: mã của app gọi thẳng hàm của React; gói chỉ có một bản React', () => {
    expect(code.match(/\(0,\s*[\w$]+\.(?:jsxs?|createElement|use[A-Z]\w*)\)/g) ?? []).toEqual([]);
    // Câu lỗi của `setState`, chỉ có ở gói `react`.
    expect(code.match(/takes an object of state variables/g)).toHaveLength(1);
  });

  it('T-05-41: bước gom giấy phép lúc đóng gói vẫn tìm ra thư mục thật của mọi thư viện, có cả React', () => {
    const names = bundledPackages(modules, ROOT).map(({ dir }) => (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string }).name);
    expect(names).toEqual(expect.arrayContaining(['react', 'react-dom']));
  });

  it('T-05-41: React đổi cách viết, hoặc import một tên React không có → build dừng', async () => {
    const plugin = directReact();
    const load = (index: string, cjs: string): unknown => {
      const self = { error: (m: string): never => { throw new Error(m); }, fs: { readFile: async (f: string) => (f.includes('cjs') ? cjs : index) } };
      return (plugin.load as (this: unknown, id: string) => unknown).call(self, '\0C:\\x\\react\\index.js?aidev-direct-react');
    };
    const index = "module.exports = require('./cjs/react.production.js');";
    expect(await load(index, 'exports.useState = 1;\nexports.lazy = 2;')).toContain('export const lazy =');
    await expect(load(index, 'export const useState = 1;')).rejects.toThrow(/directReact/);
    await expect(load('export default 1;', 'exports.useState = 1;')).rejects.toThrow(/directReact/);
    const app: Plugin = { name: 'app', resolveId: (id) => (id.endsWith('aidev-test-entry') ? ENTRY : null), load: (id) => (id === ENTRY ? "import { useKhongCo } from 'react'; console.log(useKhongCo);" : null) };
    const run = build({ root: ROOT, configFile: false, logLevel: 'silent', plugins: [app, directReact()], build: { write: false, lib: { entry: 'aidev-test-entry', formats: ['es'] } } });
    await expect(run).rejects.toThrow(/useKhongCo/);
  });

  it('remark-gfm đổi dòng bị thay → build dừng', () => {
    const { transform } = readOnlyGfm();
    const fail = (m: string): never => {
      throw new Error(m);
    };
    const run = (src: string, id: string): unknown => (transform as (this: unknown, c: string, i: string) => unknown).call({ error: fail }, src, id);
    expect(() => run('export default 1', 'C:\\x\\node_modules\\remark-gfm\\lib\\index.js')).toThrow(/remark-gfm/);
    expect(run('export default 1', '/x/node_modules/khac/lib/index.js')).toBeNull();
  });
});

describe('T-16-36: gộp chuỗi các ngôn ngữ', () => {
  it('gộp rồi tách ra đúng như cũ, kể cả khác thứ tự khoá', () => {
    const res = { vi: { f16: { a: '1', b: { c: '2' } } }, ja: { f16: { b: { c: 'に' }, a: 'い' } } };
    expect(packResources(res)).toEqual({ langs: ['ja', 'vi'], sep: '|', tree: { f16: { a: 'い|1', b: { c: 'に|2' } } } });
    expect(unpackResources(packResources(res))).toEqual(res);
  });

  it('T-05-62: chuỗi lặp ở mọi ngôn ngữ chỉ giữ một bản; khác một ngôn ngữ thì giữ riêng; khoá dạng số không làm lệch', () => {
    const res = { vi: { f16: { b: 'Lưu', 2: 'Hai', 1: 'Lưu' }, f17: { c: 'Lưu', d: 'Lưu' } }, ja: { f16: { b: '保存', 2: '二', 1: '保存' }, f17: { c: '保存', d: '保管' } } };
    expect(packResources(res).tree).toEqual({ f16: { 1: '保存|Lưu', 2: '二|Hai', b: 0 }, f17: { c: 0, d: '保管|Lưu' } });
    expect(unpackResources(JSON.parse(JSON.stringify(packResources(res))) as ReturnType<typeof packResources>)).toEqual(res);
  });

  it('T-05-40: chuỗi có sẵn ký tự ngăn → chọn ký tự khác, tách ra vẫn đúng; hết ký tự → lỗi', () => {
    const res = (a: string) => ({ vi: { f16: { a } }, ja: { f16: { a: 'い' } } });
    for (const a of ['một | hai', '|^', '']) expect(unpackResources(packResources(res(a)))).toEqual(res(a));
    expect(packResources(res('a|b^c')).sep).toBe('~');
    expect(() => packResources(res('|^~¦\u001f'))).toThrow(/ký tự ngăn/);
  });

  it('thiếu khoá, thiếu namespace, giá trị không phải chuỗi → lỗi nêu chỗ, không mất chuỗi âm thầm', () => {
    expect(() => packResources({ vi: { f16: { a: '1' } }, ja: { f16: {} } })).toThrow(/f16\.a/);
    expect(() => packResources({ vi: { f16: { a: '1' } }, ja: {} })).toThrow(/"f16"/);
    expect(() => packResources({ vi: { f16: { a: { b: '1' } } }, ja: { f16: { a: 'x' } } })).toThrow(/f16\.a/);
    expect(() => packResources({ vi: { f16: { a: ['1'] as never } }, ja: { f16: { a: ['1'] as never } } })).toThrow(/f16\.a/);
  });
});

describe('T-16-36: contracts bỏ được module không dùng', () => {
  const files = readdirSync(CONTRACTS, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

  it('luật bỏ chỉ khớp mã nguồn contracts, cả đường dẫn Windows', () => {
    const hit = (id: string): boolean => pureModules.some((r) => r.test.test(id));
    expect(hit('C:\\r\\packages\\contracts\\src\\api\\audit.ts')).toBe(true);
    expect(hit('/r/packages/contracts/src/audit.ts')).toBe(true);
    expect(hit('/r/apps/ui/src/zod-jitless.ts')).toBe(false);
  });

  it('không module nào của contracts chạy lệnh khi nạp (chỉ khai báo)', () => {
    expect(files.length).toBeGreaterThan(20);
    const declares = (s: ts.Statement): boolean =>
      ts.isImportDeclaration(s) ? s.importClause !== undefined
        : ts.isExportDeclaration(s) || ts.isVariableStatement(s) || ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)
          || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)
          // `void _x;` chỉ để TypeScript coi hằng kiểm kiểu là có dùng.
          || (ts.isExpressionStatement(s) && ts.isVoidExpression(s.expression) && ts.isIdentifier(s.expression.expression));
    const running = files.flatMap((f) => {
      const src = ts.createSourceFile(f, readFileSync(join(CONTRACTS, f), 'utf8'), ts.ScriptTarget.Latest, true);
      return src.statements.filter((s) => !declares(s)).map((s) => `${f}: ${s.getText().slice(0, 60)}`);
    });
    expect(running).toEqual([]);
  });
});
