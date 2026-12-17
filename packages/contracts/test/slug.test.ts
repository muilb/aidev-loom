import { describe, expect, it } from 'vitest';
import { AIDEV_BRANCH_RE, BRANCH_LIMITS, BranchUserSchema, NamespaceSchema, slugify, suggestNamespace } from '../src/index.ts';

describe('slugify / suggestNamespace (F10 R1, F12 R3c)', () => {
  it('AC-12-32: "Lê Bá Mùi" → le-ba-mui; kết quả hợp lệ với NamespaceSchema và BranchUserSchema', () => {
    expect(suggestNamespace('Lê Bá Mùi')).toBe('le-ba-mui');
    expect(NamespaceSchema.safeParse('le-ba-mui').success).toBe(true);
    expect(BranchUserSchema.safeParse('le-ba-mui').success).toBe(true);
  });

  it('bỏ dấu, đ → d, gộp -, bỏ - ở hai đầu', () => {
    expect(slugify('Đặng Thị Ngọc Đào', 40)).toBe('dang-thi-ngoc-dao');
    expect(slugify('  Thêm  validate / email!! ', 40)).toBe('them-validate-email');
    expect(slugify('AC-10-10: Thêm validate email', 40)).toBe('ac-10-10-them-validate-email');
    expect(slugify('Ưu tiên ỨNG DỤNG', 40)).toBe('uu-tien-ung-dung');
  });

  it('không còn ký tự nào → rỗng / null', () => {
    expect(slugify('メール検証', 40)).toBe('');
    expect(suggestNamespace('メール検証')).toBeNull();
    expect(suggestNamespace('--- / ---')).toBeNull();
  });

  it('cắt ≤ max và không kết thúc bằng -', () => {
    const ns = suggestNamespace('Nguyễn Văn Abcdefgh Long');
    expect(ns).toBe('nguyen-van-abcdefgh');
    expect(ns?.length ?? 0).toBeLessThanOrEqual(BRANCH_LIMITS.user);
    for (const t of ['a'.repeat(30), 'ab cd ef gh ij kl mn op qr', 'x-'.repeat(15)]) {
      const s = suggestNamespace(t) ?? '';
      expect(s.length).toBeLessThanOrEqual(BRANCH_LIMITS.user);
      expect(NamespaceSchema.safeParse(s).success).toBe(true);
    }
    expect(AIDEV_BRANCH_RE.test(`aidev/${suggestNamespace('Lê Bá Mùi')}/12-${slugify('Thêm validate email', BRANCH_LIMITS.slug)}`)).toBe(true);
  });
});
