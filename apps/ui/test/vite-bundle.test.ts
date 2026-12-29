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
import { packLocales, pureModules, readOnlyGfm } from '../vite-bundle.ts';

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
export const render = (text) => renderToStaticMarkup(createElement(SafeMarkdown, { text }));
`;
const testEntry: Plugin = {
  name: 'test-entry',
  resolveId: (id) => (id.endsWith('aidev-test-entry') ? ENTRY : null),
  load: (id) => (id === ENTRY ? ENTRY_CODE : null),
};

interface Built {
  bundledResources: Resource;
  render(text: string): string;
}

describe('T-16-36: gói giao diện bỏ phần thừa', () => {
  let code = '';
  let built: Built;

  beforeAll(async () => {
    const out = await build({
      root: ROOT,
      configFile: false,
      logLevel: 'error',
      plugins: [testEntry, packLocales(), readOnlyGfm()],
      define: { 'process.env.NODE_ENV': '"production"' },
      oxc: { jsx: { runtime: 'automatic', development: false } },
      // IIFE để chạy ngay trong jsdom, không ghi tệp tạm.
      build: { write: false, target: 'esnext', lib: { entry: 'aidev-test-entry', formats: ['iife'], name: 'aidevTestBundle', fileName: () => 'out.js' } },
    });
    code = (out as Rolldown.RolldownOutput[])[0]?.output[0].code ?? '';
    built = runInThisContext(`(() => { ${code}\nreturn aidevTestBundle; })()`) as Built;
  }, 60_000);

  it('NFR-10: chuỗi VI / JA trong bản build bằng đúng các tệp JSON', () => {
    expect(Object.keys(built.bundledResources).sort()).toEqual(['ja', 'vi']);
    expect(built.bundledResources).toEqual(bundledResources);
  });

  it('cây khoá chỉ có một bản trong gói', () => {
    expect(bundledResources['vi']?.['f16']).toHaveProperty('screen.needsYou');
    expect(code.match(/\bneedsYou\b["']?:\s*\[\s*[`"']Cần bạn[`"'],?|\bneedsYou\b["']?:\s*\[\s*[`"']要対応[`"']/g)).toHaveLength(1);
  });

  it('AC-03-08: Markdown của agent (bảng, việc cần làm, gạch, link, ghi chú, HTML thô) hiện như mã nguồn', () => {
    const html = built.render(MARKDOWN);
    expect(html).toBe(renderToStaticMarkup(createElement(SafeMarkdown, { text: MARKDOWN })));
    for (const part of ['<table>', 'type="checkbox"', '<del>cũ</del>', 'href="https://example.com"', '&lt;script&gt;']) expect(html).toContain(part);
  });

  it('không mang chiều cây → Markdown của remark-gfm', () => {
    expect(code.includes('Cannot serialize items with')).toBe(false); // không in cả gói ra khi đỏ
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
    expect(packResources(res)).toEqual({ langs: ['ja', 'vi'], tree: { f16: { a: ['い', '1'], b: { c: ['に', '2'] } } } });
    expect(unpackResources(packResources(res))).toEqual(res);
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
