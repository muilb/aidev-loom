import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  LOCALE_DIR,
  check,
  fileNamespace,
  flatten,
  hardcodedStrings,
  interpolationVars,
  loadCatalogs,
  usedKeys,
  type Catalog,
} from '../i18n-check.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-i18n-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const write = (rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
  fs.writeFileSync(path.join(tmp, rel), text);
};

const catalog = (nsData: Record<string, Record<string, unknown>>): Catalog => {
  const keys = new Map<string, string>();
  for (const [ns, data] of Object.entries(nsData)) {
    for (const [k, v] of flatten(data as never)) keys.set(`${ns}:${k}`, v);
  }
  return { namespaces: new Set(Object.keys(nsData)), keys };
};

describe('i18n-check theo namespace (T-12-11)', () => {
  it('AC-12-09: phát hiện khoá thiếu, rỗng, nội suy lệch và khoá dùng nhưng không khai báo', () => {
    const vi = catalog({ common: { app: { name: 'aidev', stop: 'Dừng' }, x_one: 'một', hi: 'Chào {{name}}' } });
    const ja = catalog({ common: { app: { name: 'aidev', stop: '' }, x_one: 'ひとつ', hi: 'こんにちは {{user}}', extra: 'e' } });
    const used = new Map([
      ['common:app.name', 'a.tsx'],
      ['common:x', 'b.tsx'],
      ['common:missing', 'c.tsx'],
    ]);
    const errs = check({ vi, ja }, used);
    expect(errs).toEqual([
      'Khoá "common:app.stop" rỗng trong ja',
      'Khoá "common:hi" có biến nội suy khác nhau giữa các ngôn ngữ',
      'Thiếu khoá "common:extra" trong vi',
      'Khoá "common:missing" dùng ở c.tsx nhưng không có trong tệp ngôn ngữ',
    ]);
  });

  it('T-16-83: câu riêng cho Linux phải đi cùng câu gốc, và dùng cùng biến ở hai ngôn ngữ', () => {
    const vi = catalog({ common: { a: 'A', a_linux: 'A {{x}}', b_linux: 'B' } });
    const ja = catalog({ common: { a: 'A', a_linux: 'A', b_linux: 'B' } });
    expect(check({ vi, ja }, new Map())).toEqual(['Khoá "common:a_linux" có biến nội suy khác nhau giữa các ngôn ngữ', 'Khoá "common:b_linux" không có câu gốc đi cùng']);
  });

  it('AC-12-09: namespace có ở một ngôn ngữ mà thiếu ở ngôn ngữ kia là lỗi', () => {
    const vi = catalog({ common: { a: 'A' }, f16: {} });
    const ja = catalog({ common: { a: 'A' } });
    expect(check({ vi, ja }, new Map())).toEqual(['Thiếu tệp ja/f16.json']);
  });

  it('AC-12-09: đọc locales/<lang>/<ns>.json, báo tệp kiểu cũ, namespace sai mẫu và JSON hỏng', () => {
    const dir = path.join(tmp, LOCALE_DIR);
    write(`${LOCALE_DIR}/vi/common.json`, JSON.stringify({ app: { name: 'aidev' } }));
    write(`${LOCALE_DIR}/vi/f16.json`, JSON.stringify({ screen: { sessions: 'Sessions' } }));
    write(`${LOCALE_DIR}/vi/misc.json`, '{}');
    write(`${LOCALE_DIR}/ja/common.json`, JSON.stringify({ app: { name: 'aidev' } }));
    write(`${LOCALE_DIR}/ja/f16.json`, '{ hỏng');
    write(`${LOCALE_DIR}/ja.json`, '{}');
    const { catalogs, errors } = loadCatalogs(dir);
    expect([...(catalogs.vi?.keys.keys() ?? [])]).toEqual(['common:app.name', 'f16:screen.sessions']);
    expect(errors).toContain('Tệp kiểu cũ ja.json — chuyển sang ja/<namespace>.json (T-12-11)');
    expect(errors).toContain('Namespace "misc" (vi/misc.json) không đúng mẫu common | fNN');
    expect(errors.some((e) => e.startsWith('ja/f16.json không phải JSON hợp lệ'))).toBe(true);
    expect(check(catalogs, new Map())).toContain('Thiếu tệp ja/f16.json');
  });

  it('T-10-65: đọc cả <lang>/later/<ns>.json vào cùng namespace; khoá cấp một trùng tệp chính là lỗi', () => {
    const root = path.join(tmp, 'nạp sau');
    for (const lang of ['vi', 'ja']) {
      write(`nạp sau/${lang}/f10.json`, JSON.stringify({ result: { none: 'x' }, tag: { ai: 'AI' } }));
      write(`nạp sau/${lang}/later/f10.json`, JSON.stringify({ post: { send: 'y' }, ...(lang === 'ja' ? { tag: { bot: 'z' } } : {}) }));
    }
    const { catalogs, errors } = loadCatalogs(root);
    expect([...(catalogs.vi?.keys.keys() ?? [])]).toEqual(['f10:result.none', 'f10:tag.ai', 'f10:post.send']);
    expect(errors).toEqual(['Khoá cấp một "f10:tag" có ở cả tệp chính và tệp nạp sau của ja']);
  });

  it('thiếu thư mục ngôn ngữ là lỗi', () => {
    const { errors } = loadCatalogs(path.join(tmp, 'nowhere'), ['vi']);
    expect(errors).toEqual(['Thiếu thư mục ngôn ngữ vi/']);
  });

  it('tìm khoá trong mã nguồn, gán namespace mặc định của file', () => {
    expect(usedKeys(`t('a.b'); t("f16:c"); <Trans i18nKey="d" />; tKey('f01:x'); format('x'); it('y')`)).toEqual([
      'common:a.b',
      'f16:c',
      'common:d',
      'f01:x',
    ]);
    const src = `const { t } = useTranslation('f04'); t('send'); t('common:cancel');`;
    expect(fileNamespace(src)).toBe('f04');
    expect(usedKeys(src)).toEqual(['f04:send', 'common:cancel']);
    expect(fileNamespace(`useTranslation(['f12', 'common'])`)).toBe('f12');
    expect(fileNamespace('const x = 1')).toBe('common');
  });

  it('biến nội suy, kể cả có format', () => {
    expect(interpolationVars('{{count}} lượt · {{ when, datetime }} · {{count}}')).toEqual(['count', 'when']);
    expect(interpolationVars('không có')).toEqual([]);
  });
});

describe('NFR-10: không chuỗi cứng trong JSX', () => {
  it('bắt chữ trong thẻ, thuộc tính hiển thị và {"chuỗi"} con của thẻ', () => {
    const src = [
      'export function A() {',
      '  return (',
      '    <div aria-label="Điều hướng" className="x">',
      '      Xin chào',
      "      <button title={'Dừng'}>{t('f04:stop')}</button>",
      "      <p>{'セッション'}</p>",
      '      <img alt="" />',
      '    </div>',
      '  );',
      '}',
    ].join('\n');
    expect(hardcodedStrings(src, 'a.tsx')).toEqual([
      'a.tsx:3: "Điều hướng"',
      'a.tsx:4: "Xin chào"',
      'a.tsx:5: "Dừng"',
      'a.tsx:6: "セッション"',
    ]);
  });

  it('bỏ qua generic TS, ký hiệu không có chữ, thuộc tính không hiển thị và dòng i18n-ignore', () => {
    const src = [
      'const [s] = useState<string>(init);',
      'const C = () => (',
      '  <ul className="nav" data-testid="nav">',
      '    <li>…</li>',
      '    <li>{count} × 2</li>',
      '    <li>aidev</li> {/* i18n-ignore tên sản phẩm */}',
      '  </ul>',
      ');',
    ].join('\n');
    expect(hardcodedStrings(src, 'b.tsx')).toEqual([]);
  });
});
