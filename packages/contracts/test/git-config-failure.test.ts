// `session.gitConfigFailure` (F10 R2b, T-10-17): bản trả qua API của kết quả so cấu hình git, có trần và đã che secret.
import { describe, expect, it } from 'vitest';
import {
  ENGINE_QUERIES, GIT_CONFIG_FAILURE_VIEW_LIMITS as L, type GitConfigChange, type GitConfigFailureOutput, GitConfigFailureOutputSchema,
  gitConfigFailureView, REDACTED,
} from '../src/index.ts';

const SID = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const change = (over: Partial<GitConfigChange> = {}): GitConfigChange => ({
  file: 'C:/repo/.git/config', scope: 'repo', kind: 'added', key: 'filter.x.clean', values: ['node x.js'], restored: true, ...over,
});
const changed = (changes: GitConfigChange[], truncated?: boolean): GitConfigFailureOutput =>
  GitConfigFailureOutputSchema.parse({ gitConfig: { changes, ...(truncated ? { truncated } : {}) }, gitConfigError: { cause: 'git_config_changed', message: 'Agent đổi cấu hình git' } });

const { input, output } = ENGINE_QUERIES['session.gitConfigFailure'];
const valid = (v: ReturnType<typeof gitConfigFailureView>): boolean => output.safeParse({ stepRunId: SID, stepId: 'implement', ...v }).success;

describe('session.gitConfigFailure', () => {
  it('stepRunId tuỳ chọn; trả null khi bước không dừng vì cấu hình git', () => {
    expect(input.safeParse({ sessionId: SID }).success).toBe(true);
    expect(input.safeParse({ sessionId: SID, stepRunId: SID }).success).toBe(true);
    expect(input.safeParse({ sessionId: SID, x: 1 }).success).toBe(false);
    expect(output.parse(null)).toBeNull();
  });

  it('kết quả nhỏ giữ nguyên, không báo bị cắt', () => {
    const o = changed([change(), change({ kind: 'removed', key: 'core.sshcommand', values: undefined })]);
    const v = gitConfigFailureView(o);
    expect(v).toEqual({ failure: o, valuesTruncated: false });
    expect(valid(v)).toBe(true);
  });

  it('AC-10-72: địa chỉ `origin` vừa bị bỏ đi cùng kết quả, secret trong đó bị che', () => {
    const token = ['gh', 'p_', 'A1b2C3d4'.repeat(5)].join('');
    const o = changed([change()]);
    const v = gitConfigFailureView({ ...o, gitConfig: { changes: [change()], droppedOrigin: ['https://git.example.test/a.git', `https://git.example.test/${token}/a.git`] } });
    expect(v.failure.gitConfig?.droppedOrigin).toEqual(['https://git.example.test/a.git', `https://git.example.test/${REDACTED}/a.git`]);
    expect(valid(v)).toBe(true);
  });

  it('quá 100 thay đổi → giữ các mục đầu và báo truncated; cờ có sẵn được giữ', () => {
    const v = gitConfigFailureView(changed(Array.from({ length: L.changes + 1 }, (_, i) => change({ key: `filter.f${i}.clean` }))));
    expect(v.failure.gitConfig?.changes).toHaveLength(L.changes);
    expect(v.failure.gitConfig?.changes[0]?.key).toBe('filter.f0.clean');
    expect(v.failure.gitConfig?.truncated).toBe(true);
    expect(gitConfigFailureView(changed([change()], true)).failure.gitConfig?.truncated).toBe(true);
    expect(gitConfigFailureView(changed(Array.from({ length: L.changes }, () => change()))).failure.gitConfig?.truncated).toBeUndefined();
  });

  it('giá trị dài bị cắt; hết trần tổng thì bỏ giá trị nhưng vẫn giữ thay đổi', () => {
    const long = gitConfigFailureView(changed([change({ values: ['x'.repeat(L.valueChars + 1)] })]));
    expect(long.failure.gitConfig?.changes[0]?.values).toEqual(['x'.repeat(L.valueChars)]);
    expect(long.valuesTruncated).toBe(true);

    const many = gitConfigFailureView(changed(Array.from({ length: 50 }, () => change({ values: ['y'.repeat(L.valueChars)] }))));
    const kept = many.failure.gitConfig?.changes ?? [];
    expect(kept).toHaveLength(50);
    expect(kept.filter((c) => c.values).length).toBe(Math.floor(L.totalValueChars / L.valueChars));
    expect(many.valuesTruncated).toBe(true);
    expect(valid(many)).toBe(true);
  });

  it('INV-12: secret trong giá trị và message bị che, kể cả khi nằm ngang chỗ cắt', () => {
    const key = ['gh', 'p_', 'A1b2C3d4'.repeat(5)].join('');
    const o = changed([change({ values: [`curl -H ${key}`, `${'x'.repeat(L.valueChars - 10)} ${key}`] })]);
    const v = gitConfigFailureView({ ...o, gitConfigError: { cause: 'git_config_changed', message: `lỗi ${key}` } });
    expect(JSON.stringify(v)).not.toContain(key.slice(0, 9));
    expect(v.failure.gitConfigError.message).toBe(`lỗi ${REDACTED}`);
  });

  it('git_config_unchecked: không kèm kết quả so của lần dừng trước', () => {
    const v = gitConfigFailureView({ ...changed([change()]), gitConfigError: { cause: 'git_config_unchecked', message: 'Hơn 512 khoá' } });
    expect(v.failure).toEqual({ gitConfigError: { cause: 'git_config_unchecked', message: 'Hơn 512 khoá' } });
    expect(valid(v)).toBe(true);
  });

  it('output vượt trần (engine quên rút gọn) → schema từ chối', () => {
    const big = changed(Array.from({ length: L.changes + 1 }, () => change()));
    expect(valid({ failure: big, valuesTruncated: false })).toBe(false);
    expect(valid({ failure: changed([change({ values: ['x'.repeat(L.valueChars + 1)] })]), valuesTruncated: false })).toBe(false);
  });
});
