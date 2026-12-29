// Đổi trạng thái session thành tin báo lên thẻ (F17 R18, R19, R20, AC-17-26, AC-17-27; T-17-30).
import { SESSION_FAIL_REASONS, SESSION_STATES, STATION_COMMANDS } from '@aidev/contracts';
import type { CheckRunView, SessionProgressView } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { sessionReport } from '../src/session-report.ts';

const ID = '01J0000000000000000000000A';
const [OLD, NOW] = ['a'.repeat(40), 'b'.repeat(40)];
const PR = 'https://example.test/web/pull/7';
const facts = (over: Partial<SessionProgressView> = {}): SessionProgressView => ({
  state: 'running', waitingFor: null, stateReason: null, stepId: 'code', branch: 'aidev/an/ws-12', commit: NOW, checkRuns: [], pr: null, ...over,
});
const run = (stepId: string, state: CheckRunView['state'], checkedSha: string | null = NOW): CheckRunView => ({ stepId, state, checkedSha });
const checks = (...checkRuns: CheckRunView[]) => sessionReport(facts({ checkRuns })).input.checks;

describe('tiến độ (R18)', () => {
  it('đang chạy: bước, nhánh, commit; không chờ duyệt, không bị chặn', () => {
    expect(sessionReport(facts())).toEqual({
      name: 'card.progress', needsPrLink: false,
      input: { step: 'code', waitingApproval: false, branch: 'aidev/an/ws-12', commit: NOW, checks: null, blocked: null },
    });
  });

  it('chỉ chờ duyệt mới báo "đang chờ duyệt", không phải chờ nhập hay chờ session con', () => {
    const waiting = (waitingFor: SessionProgressView['waitingFor']) => sessionReport(facts({ state: 'waiting', waitingFor })).input;
    expect(waiting('approval')).toMatchObject({ waitingApproval: true, blocked: null });
    expect(waiting('input')).toMatchObject({ waitingApproval: false, blocked: null });
    expect(waiting('children')).toMatchObject({ waitingApproval: false, blocked: null });
  });

  it('kết quả check: lần chạy mới nhất của mỗi bước, và chỉ của commit hiện tại', () => {
    expect(checks()).toBeNull();
    expect(checks(run('lint', 'passed'), run('test', 'passed'))).toBe('passed');
    expect(checks(run('lint', 'passed'), run('test', 'failed'))).toBe('failed');
    expect(checks(run('test', 'failed'), run('test', 'passed'))).toBe('passed');
    expect(checks(run('lint', 'passed'), run('test', 'running', null))).toBeNull();
    expect(checks(run('test', 'passed', OLD))).toBeNull();
    expect(checks(run('test', 'failed', OLD))).toBeNull();
    expect(checks(run('lint', 'passed'), run('test', 'skipped', null))).toBe('passed');
    expect(sessionReport(facts({ commit: null, checkRuns: [run('test', 'passed', null)] })).input.checks).toBeNull();
  });
});

describe('bị chặn (R20, AC-17-27)', () => {
  it('session lỗi hoặc bị từ chối: thẻ ở lại "Đang làm", kèm mã lý do và bước dừng lại', () => {
    for (const stateReason of SESSION_FAIL_REASONS) {
      expect(sessionReport(facts({ state: 'failed', stateReason }))).toMatchObject({ name: 'card.progress', needsPrLink: false, input: { step: 'code', blocked: stateReason } });
    }
    expect(sessionReport(facts({ state: 'failed' })).input).toMatchObject({ blocked: 'internal_error' });
  });

  it('người dùng huỷ session cũng là bị chặn; chạy tiếp thì hết', () => {
    expect(sessionReport(facts({ state: 'cancelled' })).input).toMatchObject({ blocked: 'cancelled' });
    expect(sessionReport(facts({ state: 'queued', stateReason: 'interrupted' })).input).toMatchObject({ blocked: null });
  });
});

describe('PR (R19, AC-17-26)', () => {
  it('có PR: gửi link kèm đúng commit đã đẩy, dù session còn bước sau hay đã lỗi', () => {
    const pr = { kind: 'pr', url: PR, pushedSha: NOW } as const;
    const submit = { name: 'card.submit', input: { prUrl: PR, branch: 'aidev/an/ws-12', commit: NOW, checks: 'passed' } };
    const checkRuns = [run('test', 'passed')];
    for (const state of ['running', 'succeeded', 'failed'] as const) expect(sessionReport(facts({ state, commit: OLD, checkRuns, pr }))).toEqual(submit);
  });

  it('không tự tạo được PR: ở lại "Đang làm" và nhắc dán link', () => {
    const reminded = { name: 'card.progress', needsPrLink: true, input: { blocked: null } };
    expect(sessionReport(facts({ pr: { kind: 'compare', url: 'https://example.test/web/compare/main...x', pushedSha: NOW } }))).toMatchObject(reminded);
    expect(sessionReport(facts({ state: 'succeeded', pr: { kind: 'local', pushedSha: NOW } }))).toMatchObject(reminded);
    // Workflow không có bước tạo PR.
    expect(sessionReport(facts({ state: 'succeeded' }))).toMatchObject(reminded);
    // Link trạm không nhận.
    expect(sessionReport(facts({ pr: { kind: 'pr', url: 'https://an:mk@example.test/pull/7', pushedSha: NOW } }))).toMatchObject(reminded);
  });
});

it('mọi trạng thái đều ra tin mà trạm nhận', () => {
  const claim = { cardId: ID, claimToken: ID };
  for (const state of SESSION_STATES) {
    for (const pr of [null, { kind: 'pr', url: PR, pushedSha: NOW } as const]) {
      const { name, input } = sessionReport(facts({ state, stepId: null, branch: null, pr }));
      expect(STATION_COMMANDS[name].safeParse({ ...input, ...claim }).error).toBeUndefined();
    }
  }
});
