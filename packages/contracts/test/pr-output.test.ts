// Khoá mới của output `git.pr`, event `pr_created`, query `session.prContent` (F10 §6; T-10-23).
import { describe, expect, it } from 'vitest';
import { apiEndpoint, apiKind, GitPrOutputSchema, PR_CONTENT_LIMITS, PrCreatedPayloadSchema } from '../src/index.ts';

const pushedSha = 'a'.repeat(40);
const url = 'https://git.example.test/team/app/-/merge_requests/12';
const ok = (o: object) => GitPrOutputSchema.safeParse({ pushedSha, ...o }).success;

describe('output git.pr (F10 §6)', () => {
  it('dữ liệu cũ vẫn đọc được: không có khoá mới', () => {
    expect(ok({ kind: 'pr', url })).toBe(true);
    expect(ok({ kind: 'compare', url })).toBe(true);
    expect(ok({ kind: 'local' })).toBe(true);
  });

  it('url: bắt buộc với pr, có thể vắng với compare, không có với local', () => {
    expect(ok({ kind: 'pr' })).toBe(false);
    expect(ok({ kind: 'compare' })).toBe(true);
    expect(ok({ kind: 'local', url })).toBe(false);
  });

  it('via khớp kind: pr do gh hoặc lệnh, compare là link, local không có', () => {
    expect([ok({ kind: 'pr', url, via: 'gh' }), ok({ kind: 'pr', url, via: 'command' }), ok({ kind: 'compare', via: 'link' })]).toEqual([true, true, true]);
    expect([ok({ kind: 'pr', url, via: 'link' }), ok({ kind: 'compare', url, via: 'gh' }), ok({ kind: 'local', via: 'link' })]).toEqual([false, false, false]);
  });

  it('AC-10-23 (hình dạng): title, body, lý do chỉ ở compare; body rỗng vẫn tính là có', () => {
    expect(ok({ kind: 'compare', url, via: 'link', title: 'Sửa lỗi', body: '## Nguồn gốc (aidev)', fallbackReason: 'gh_failed' })).toBe(true);
    for (const extra of [{ title: 'x' }, { body: '' }, { fallbackReason: 'gh_failed' }]) {
      expect(ok({ kind: 'pr', url, ...extra }), JSON.stringify(extra)).toBe(false);
      expect(ok({ kind: 'local', ...extra }), JSON.stringify(extra)).toBe(false);
    }
  });

  it('AC-10-25 (hình dạng): phần cuối stderr chỉ kèm lỗi của lệnh project, tối đa 2 KB', () => {
    const cmd = (fallbackReason?: string, commandStderrTail = 'lỗi') => ok({ kind: 'compare', url, commandStderrTail, ...(fallbackReason ? { fallbackReason } : {}) });
    expect(['command_failed', 'command_no_url', 'command_timeout'].map((r) => cmd(r))).toEqual([true, true, true]);
    expect([cmd(), cmd('gh_failed'), cmd('untrusted_command'), cmd('khac')]).toEqual([false, false, false, false]);
    expect(cmd('command_failed', 'x'.repeat(PR_CONTENT_LIMITS.stderrTail + 1))).toBe(false);
  });

  it('trần đếm theo byte UTF-8, không theo ký tự', () => {
    // `ế` là 3 byte.
    const fit = (max: number, over: number) => 'ế'.repeat(Math.floor(max / 3) + over);
    const c = (extra: object) => ok({ kind: 'compare', url, ...extra });
    for (const over of [0, 1]) {
      expect(c({ title: fit(PR_CONTENT_LIMITS.title, over) }), `title ${over}`).toBe(over === 0);
      expect(c({ body: fit(PR_CONTENT_LIMITS.body, over) }), `body ${over}`).toBe(over === 0);
      expect(c({ fallbackReason: 'command_failed', commandStderrTail: fit(PR_CONTENT_LIMITS.stderrTail, over) }), `stderr ${over}`).toBe(over === 0);
    }
  });
});

describe('event pr_created và query session.prContent', () => {
  it('event nhận via, fallbackReason; không nhận tiêu đề hay nội dung PR', () => {
    const p = { kind: 'compare', url, branch: 'aidev/an/7-sua-loi', baseBranch: 'main' };
    expect(PrCreatedPayloadSchema.safeParse(p).success).toBe(true);
    expect(PrCreatedPayloadSchema.safeParse({ ...p, via: 'link', fallbackReason: 'untrusted_command' }).success).toBe(true);
    expect(PrCreatedPayloadSchema.safeParse({ ...p, title: 'x' }).success).toBe(false);
  });

  it('session.prContent là query, trả {title, body} hoặc null', () => {
    expect(apiKind('session.prContent')).toBe('query');
    const out = apiEndpoint('session.prContent')?.output;
    expect(out?.safeParse(null).success).toBe(true);
    expect(out?.safeParse({ title: 'Sửa', body: '' }).success).toBe(true);
    expect(out?.safeParse({ title: 'Sửa' }).success).toBe(false);
  });

  it('session.prContent trả kèm phần cuối stderr của lệnh tạo PR, dài đúng trần thì nhận, hơn một byte thì không', () => {
    const out = apiEndpoint('session.prContent')?.output;
    const max = PR_CONTENT_LIMITS.stderrTail;
    expect(out?.safeParse({ title: 'Sửa', body: '', commandStderrTail: 'x'.repeat(max) }).success).toBe(true);
    expect(out?.safeParse({ title: 'Sửa', body: '', commandStderrTail: `${'x'.repeat(max - 1)}ấ` }).success).toBe(false);
  });
});
