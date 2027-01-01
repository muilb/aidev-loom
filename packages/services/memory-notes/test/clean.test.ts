// F15 R36: làm sạch chữ của ghi nhớ; đọc `notes` AI trả về.
import { describe, expect, it } from 'vitest';
import { agentNotes, cleanContent, repoPath } from '../src/clean.ts';

const note = (over: object = {}) => ({ outcome: 'success' as const, title: 't', what: '', why: '', next: '', paths: [], tags: [], ...over });

describe('cleanContent', () => {
  it('AC-15-21: bỏ khối code dù viết liền dòng, lồng nháy hay không đóng; chữ quanh nó và tên hàm trong nháy đơn còn lại', () => {
    const what = (s: string) => cleanContent(note({ what: s })).what;
    expect(what('a ```x``` b')).toBe('a \n b');
    expect(what('a\n````md\n```\ny\n```\n````\nb')).toBe('a\n\nb');
    expect(what('a\n~~~\nkhông đóng\nhết')).toBe('a');
    expect(what('gọi `doThing()` trước')).toBe('gọi `doThing()` trước');
  });
  it('AC-15-21: che khoá trước khi cắt, nên khoá nằm ngang chỗ cắt không lọt một nửa', () => {
    const s = cleanContent(note({ what: `${'x '.repeat(240)}ghp_${'a1'.repeat(20)}` })).what;
    expect(s).not.toContain('ghp_');
    expect(s.length).toBeLessThanOrEqual(500);
  });
  it('tiêu đề thành một dòng, không cắt đôi một ký tự', () => {
    expect(cleanContent(note({ title: 'a\nb' })).title).toBe('a b');
    const t = cleanContent(note({ title: '😀'.repeat(60) })).title;
    expect([t.length <= 80, t.endsWith('😀…')]).toEqual([true, true]);
  });
  it('tối đa 8 tag, 20 đường dẫn, không trùng; tag `outcome…` là của app', () => {
    const c = cleanContent(note({ tags: ['Outcome/x', ...Array.from({ length: 12 }, (_, i) => `t${i}`)], paths: Array.from({ length: 50 }, (_, i) => `f${i % 30}.ts`) }));
    expect([c.tags.length, c.paths.length, c.tags[0]]).toEqual([8, 20, 't0']);
  });
});

it('R36: đường dẫn phải nằm trong repo', () => {
  for (const p of ['/etc/x', 'C:\\x', '~/x', 'a/../b', '..', '.aidev/memory/a.md', './.AIDEV/x', 'https://x/y', 'a\nb', ' ', `k/ghp_${'a1'.repeat(20)}`]) expect(repoPath(p), p).toBeNull();
  expect(['./src/a.ts', 'src\\a.ts', 'src/**', 'a..b/c'].map(repoPath)).toEqual(['src/a.ts', 'src/a.ts', 'src/**', 'a..b/c']);
});

it('output không có `notes` → null; mục sai khuôn hay hết tiêu đề thì bỏ, mục còn lại vẫn giữ', () => {
  expect([undefined, null, {}, { structured: null }, { structured: { notes: 'x' } }].map(agentNotes)).toEqual([null, null, null, null, null]);
  expect(agentNotes({ structured: { notes: [note({ why: null, paths: null }), { title: 'x' }, note({ title: '```a```' })] } })).toEqual([note()]);
  expect(agentNotes({ structured: { notes: [] } })).toEqual([]);
});
