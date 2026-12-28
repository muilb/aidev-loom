// Gộp chữ và tách từ khoá của index memory (F15 R9; T-15-05); glob ở `glob.test.ts`. Truy vấn trên DB thật ở `engine-host/test/memory-index.test.ts`.
import { describe, expect, it } from 'vitest';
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
