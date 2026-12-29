// T-16-56: nút và ô nhập ở thẻ duyệt, Projects, Settings dùng kiểu chung (`theme/controls.css`), không để kiểu mặc định của
// trình duyệt đứng cạnh. Đọc cây cú pháp của từng file, nên nút thêm sau này quên lớp cũng bị bắt.
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = resolve(fileURLToPath(import.meta.url), '../../src');
const DIRS = '{components/approval,screens/projects,screens/settings}';
/** Lớp hợp lệ: kiểu chung, hoặc nút cố ý trông như liên kết / mục danh sách / nhãn. */
const STYLED = /\b(sh-btn|sh-input|sh-nav-item|ap-link|pj-item-main|pj-badge)\b/;
const NATIVE = new Set(['checkbox', 'radio', 'hidden']);
/** Hộp thoại đổi ở T-12-59, ô số ở T-12-60, guard ở T-16-56 phần 2: xong phần nào thì bỏ tên đó. */
const LATER = /(EditRoleLabelDialog|RemoveRoleDialog|DataCleanupDialog|SecurityConfirm|NumberField|GuardForm|GuardSection|GuardTester)\.tsx$/;

function unstyled(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(resolve(SRC, file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) && /Dialog\.Content$/.test(node.openingElement.tagName.getText())) return;
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attr = (name: string) => node.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name)?.getText() ?? '';
      // Ô trong `DialogField` nhận lớp chung qua `{...control}`.
      const fromField = node.attributes.properties.some((p) => ts.isJsxSpreadAttribute(p) && p.expression.getText() === 'control');
      const tag = node.tagName.getText();
      const type = /"(\w+)"/.exec(attr('type'))?.[1] ?? '';
      if (/^(button|input|select|textarea)$/.test(tag) && !NATIVE.has(type) && !fromField && !STYLED.test(attr('className'))) {
        found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} <${tag}>`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('T-16-56: nút và ô nhập dùng kiểu chung', () => {
  const files = globSync(`${DIRS}/**/*.tsx`, { cwd: SRC }).filter((f) => !f.includes('.test.') && !LATER.test(f));

  it('có file để kiểm ở cả ba nơi', () => {
    for (const dir of ['approval', 'projects', 'settings']) expect(files.some((f) => f.includes(dir))).toBe(true);
  });

  it('không còn nút hay ô nhập nào giữ kiểu mặc định', () => expect(files.flatMap(unstyled)).toEqual([]));
});
