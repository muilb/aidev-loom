// Gộp chữ, tách từ khoá và glob của index memory (F15 R9; T-15-05). Truy vấn trên DB thật ở `engine-host/test/memory-index.test.ts`.
import { describe, expect, it } from 'vitest';
import { globFiles } from '../src/glob.ts';
import { countIn, foldText, likePattern, matchExpr, searchTerms } from '../src/search-text.ts';

const terms = (s: string) => searchTerms(foldText(s));

describe('service-memory — chữ để tìm (T-15-05, F15 R9)', () => {
  it('AC-15-06 (một phần): bỏ dấu, đ/Đ → d, chữ thường, toàn / nửa độ rộng; NFD như NFC; dấu đục của kana giữ nguyên', () => {
    expect(foldText('Đăng nhập Ộ đường')).toBe('dang nhap o duong');
    expect(foldText('Đăng nhập'.normalize('NFD'))).toBe('dang nhap');
    expect(foldText('ＡＰＩ ｴﾗｰ ガード İ')).toBe('api エラー ガード i');
    expect(foldText('ガ'.normalize('NFD'))).toBe('ガ');
    expect(foldText('a\u0000b\nc\u200bd')).toBe('a b cd');
  });

  it('tách từ khoá: < 3 ký tự sang LIKE, một chữ cái bỏ, kanji dài thành đoạn 3 và 2 ký tự, hiragana chỉ dùng khi không có gì khác', () => {
    expect(terms('Sửa UI ở màn đăng nhập, UI refresh_token!')).toEqual({ long: ['sua', 'man', 'dang', 'nhap', 'refresh_token'], short: ['ui'] });
    expect(terms('認証のリフレッシュを修正 鍵')).toEqual({ long: ['リフレッシュ'], short: ['認証', '修正', '鍵'] });
    expect(terms('認証処理')).toEqual({ long: ['認証処', '証処理'], short: ['認証', '証処', '処理'] });
    expect(terms('認証失')).toEqual({ long: ['認証失'], short: [] });
    expect(terms('について')).toEqual({ long: ['について'], short: [] });
    expect(terms('" * ( ) - : ^ % \\ 🎉 a 1')).toEqual({ long: [], short: [] });
  });

  it('câu hỏi dài: số từ khoá có trần, giữ từ đứng trước', () => {
    const many = terms(Array.from({ length: 500 }, (_, i) => `tu${i} x${i % 10}`).join(' '));
    expect([many.long.length, many.long[0], many.short.length, many.short[0]]).toEqual([64, 'tu0', 8, 'x0']);
    expect(many.long).toHaveLength(new Set(many.long).size);
  });

  it('MATCH và LIKE: mọi ký tự đặc biệt thành chữ thường', () => {
    expect(matchExpr(['a"b', 'OR'])).toBe('"a""b" OR "OR"');
    expect(likePattern('5%_\\')).toBe('%5\\%\\_\\\\%');
  });

  it('đếm từ: `whole` cần ranh giới từ với chữ Latin, không cần với chữ Nhật', () => {
    expect(countIn('ui build ui-kit gui', 'ui', true)).toBe(2);
    expect(countIn('ui build ui-kit gui', 'ui', false)).toBe(4);
    expect(countIn('再認証処理', '認証', true)).toBe(1);
    expect(countIn('abc', '', true)).toBe(0);
  });
});

describe('service-memory — glob của `paths` (T-15-05, Q1-F15-1)', () => {
  const hit = (glob: string, file: string) => globFiles([file])(glob).length === 1;

  it.each([
    ['src/auth/**', 'src/auth/a/b.ts', true], ['src/auth/**', 'src/auth/a.ts', true], ['src/auth/**', 'src/authz/a.ts', false], ['src/auth/**', 'src/auth', false], ['src/a*/**', 'src/auth', false], ['?/**', 'a', false], ['a*/**', 'ab/c', true],
    ['src/*.ts', 'src/a.ts', true], ['src/*.ts', 'src/a/b.ts', false], ['src/*/b.ts', 'src/a/b.ts', true], ['src/?.ts', 'src/a.ts', true], ['src/?.ts', 'src/ab.ts', false], ['src/?.ts', 'src/.ts', false],
    ['**/x.ts', 'x.ts', true], ['**/x.ts', 'a/b/x.ts', true], ['**/x.ts', 'a/yx.ts', false], ['a/**/z/*.ts', 'a/z/1.ts', true], ['a/**/z/*.ts', 'a/z/q/z/1.ts', true], ['a/**/z/*.ts', 'a/b/1.ts', false],
    ['a/x**y', 'a/x1y', true], ['a/x**y', 'a/x/y', false], ['**', 'a/b', true], ['*', 'a/b', false],
    ['src/api/client.ts', 'src/api/client.ts', true], ['src/api/client.ts', 'src/api/Client.ts', false], ['src/api', 'src/api/client.ts', false],
    ['app/[id]/*.tsx', 'app/[id]/page.tsx', true], ['app/[id]/*.tsx', 'app/i/page.tsx', false], ['a.ts', 'axts', false], ['./src/*', 'src/a', true], ['/src/*', 'src/a', true],
    ['tài liệu/*'.normalize('NFD'), 'tài liệu/a.md', true], ['a/*b*c', 'a/xbybzc', true], ['a/*b*c', 'a/xbybz', false],
  ])('%s với %s → %s', (glob, file, want) => expect(hit(glob, file)).toBe(want));

  it('glob ác ý không làm treo: thời gian theo tích độ dài, không theo cấp số nhân', () => {
    const start = performance.now();
    expect(hit(`${'*a'.repeat(240)}b`, 'a'.repeat(500))).toBe(false);
    expect(hit(`${'**/a/'.repeat(90)}b`, `${'a/'.repeat(240)}c`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
