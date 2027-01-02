// @vitest-environment jsdom
// T-12-41: Settings › Chung › Dọn dữ liệu (F12 R14b, F13 R9; AC-12-34 phần UI) trên engine giả — xem trước rồi mới dọn, tuỳ chọn
// xoá nội dung transcript, tiến độ / dừng / kết quả qua topic `audit`, các lỗi engine trả.
import { ApiFailure, apiError, type AuditJobEvent, type CleanupKindResult, type CleanupPlan } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { registerFakeAuditJobs } from '../src/screens/audit/fake-jobs.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const P1 = '01JK0000000000000000000001';
const PURGE_DAYS = 'Xoá khi session đã kết thúc quá (ngày)';
const J1 = '01JJ0000000000000000000001';
const J2 = '01JJ0000000000000000000002';
const MB = 1024 * 1024;
const kinds = (gzip: number, purge: number, sdk: number, attachments = 0): CleanupPlan['kinds'] => [
  { kind: 'transcript_gzip', items: gzip, bytes: gzip * MB },
  { kind: 'transcript_purge', items: purge, bytes: purge * MB },
  { kind: 'sdk_session', items: sdk, bytes: sdk * MB },
  { kind: 'attachments', items: attachments, bytes: attachments * MB },
];
const plan = (k = kinds(1200, 0, 3), planId = P1): CleanupPlan => ({ planId, expiresAt: Date.now() + 600_000, kinds: k });
const result = (k: CleanupPlan['kinds'], skipped = 0): { kinds: CleanupKindResult[] } => ({ kinds: k.map((x, i) => ({ ...x, skipped: i === 0 ? skipped : 0 })) });
const fail = (...a: Parameters<typeof apiError>) => () => {
  throw new ApiFailure(apiError(...a));
};

async function setup(over: FakeHandlers = {}, lng: 'vi' | 'ja' = 'vi') {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'general' } }, lng);
  const { engine } = await renderInShell(
    { ...settings.handlers, 'data.cleanupPreview': () => plan(), 'data.cleanup': () => ({ jobId: J1 }), 'audit.cancel': () => ({ cancelled: true }), ...over },
    lng,
  );
  const section = await screen.findByRole('group', { name: lng === 'vi' ? 'Dọn dữ liệu' : 'データの整理' });
  const user = userEvent.setup();
  const emit = (state: AuditJobEvent['state'], done: number, extra: object = {}, jobId = J1) =>
    act(async () => engine.emit('audit', [{ type: 'job', jobId, kind: 'cleanup', state, progress: { done, total: 1203 }, ...extra } as AuditJobEvent]));
  const action = () => within(section).getByRole('button', { name: 'Dọn ngay…' });
  const dialog = async () => {
    await user.click(action());
    return screen.findByRole('alertdialog', { name: 'Dọn dữ liệu cũ?' });
  };
  return {
    settings, engine, section, user, emit, action, dialog,
    calls: (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input),
    /** Mở xem trước rồi xác nhận. */
    start: async (n = '1.203') => {
      const d = await dialog();
      await user.click(await within(d).findByRole('button', { name: `Dọn ${n} mục` }));
      await within(section).findByRole('button', { name: 'Dừng dọn' });
    },
  };
}

const rows = (d: HTMLElement) => within(d).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent?.replace(/\s/g, ' ')));

describe('Settings › Chung › Dọn dữ liệu (T-12-41)', () => {
  it('AC-12-34: "Dọn ngay" hiện xem trước số mục và dung lượng theo loại; chưa xác nhận thì không dọn, xác nhận gửi đúng planId', async () => {
    const t = await setup();
    expect(t.calls('data.cleanupPreview')).toEqual([]); // mở màn không quét đĩa
    const d = await t.dialog();
    await within(d).findByRole('table');
    expect(rows(d)).toEqual([
      ['Nén transcript cũ', '1.200', '1,2 GB'],
      ['Xoá nội dung transcript quá 90 ngày', '0', '0 byte'],
      ['Xoá file phiên Claude / Codex không còn dùng', '3', '3 MB'],
      ['Xoá ảnh và file đính kèm của session đã kết thúc quá 30 ngày', '0', '0 byte'],
    ]);
    expect(d.textContent).toContain('Phần bị xoá không khôi phục được.');
    expect(t.calls('data.cleanup')).toEqual([]);
    await t.user.click(within(d).getByRole('button', { name: 'Dọn 1.203 mục' }));
    expect(t.calls('data.cleanup')).toEqual([{ planId: P1 }]);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('AC-12-34: Huỷ nhận focus sẵn; Enter, Esc hay Huỷ đều không dọn, focus về "Dọn ngay", mở lại thì xem trước mới', async () => {
    const t = await setup();
    for (const key of ['{Enter}', '{Escape}']) {
      const d = await t.dialog();
      await within(d).findByRole('table');
      expect(document.activeElement).toBe(within(d).getByRole('button', { name: 'Huỷ' }));
      await t.user.keyboard(key);
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(t.action()));
    }
    expect(t.calls('data.cleanup')).toEqual([]);
    expect(t.calls('data.cleanupPreview')).toHaveLength(2);
  });

  it('AC-12-34: đang tính thì chưa có nút xác nhận; không có gì để dọn hoặc lỗi thì chỉ đóng được', async () => {
    let answer: (p: CleanupPlan) => void = () => {};
    let preview: () => CleanupPlan | Promise<CleanupPlan> = () => new Promise((r) => (answer = r));
    const t = await setup({ 'data.cleanupPreview': () => preview() });
    const d = await t.dialog();
    expect(within(d).getByRole('status').textContent).toBe('Đang tính số mục và dung lượng…');
    expect(within(d).getAllByRole('button').map((b) => b.textContent)).toEqual(['Đóng']);
    await act(async () => answer(plan(kinds(0, 0, 0))));
    expect((await within(d).findByText('Không có gì cần dọn.')).getAttribute('role')).toBe('status');
    expect(within(d).getAllByRole('button').map((b) => b.textContent)).toEqual(['Đóng']);
    await t.user.click(within(d).getByRole('button', { name: 'Đóng' }));
    preview = fail('unsupported', 'x', { reason: 'not_configured' });
    const again = await t.dialog();
    expect((await within(again).findByRole('alert')).textContent).toBe('Không xem trước được (mã unsupported). Chưa có gì bị dọn.');
    expect(within(again).getAllByRole('button')).toHaveLength(1);
  });

  it('F12 R14b: chỉ có phần nén → không cảnh báo mất dữ liệu', async () => {
    const t = await setup({ 'data.cleanupPreview': () => plan(kinds(2, 0, 0)) });
    const d = await t.dialog();
    await within(d).findByRole('table');
    expect(d.textContent).toContain('Dung lượng của phần nén là cỡ trước khi nén.');
    expect(d.textContent).not.toContain('không khôi phục được');
    expect(d.textContent).toContain('Bản sao dữ liệu mà aidev giữ lúc cập nhật không được dọn ở đây.');
  });

  it('F13 R9: tiến độ theo mục, xong hiện kết quả từng loại và số mục bỏ qua; focus về "Dọn ngay"', async () => {
    const t = await setup();
    await t.start();
    expect(t.action().getAttribute('aria-disabled')).toBe('true');
    await t.user.click(t.action());
    expect(t.calls('data.cleanupPreview')).toHaveLength(1);
    await t.emit('running', 400);
    expect(t.section.textContent).toContain('400 / 1.203 mục');
    within(t.section).getByRole('button', { name: 'Dừng dọn' }).focus();
    await t.emit('done', 1203, { result: result(kinds(1198, 0, 3), 2) });
    expect(document.activeElement).toBe(t.action());
    const text = t.section.textContent?.replace(/\u00a0/g, ' ');
    expect(text).toContain('✓ Đã nén 1.198 tệp transcript (1,2 GB trước khi nén).');
    expect(text).toContain('✓ Đã xoá file của 3 phiên Claude / Codex (3 MB).');
    expect(text).not.toContain('Đã xoá nội dung');
    expect(text).toContain('không xoá được: 2.');
    expect(t.action().getAttribute('aria-disabled')).toBe('false');
  });

  it('F13 R9: mọi mục đều bị bỏ qua → nói rõ không dọn được mục nào', async () => {
    const t = await setup();
    await t.start();
    await t.emit('done', 1203, { result: result(kinds(0, 0, 0), 1203) });
    expect(t.section.textContent).toContain('Không có mục nào được dọn.');
    expect(t.section.textContent).toContain('không xoá được: 1.203.');
  });

  it('F13 R9: Dừng dọn gửi đúng jobId, nói rõ phần đã dọn không hoàn lại', async () => {
    const t = await setup();
    await t.start();
    await t.user.click(within(t.section).getByRole('button', { name: 'Dừng dọn' }));
    expect(t.calls('audit.cancel')).toEqual([{ jobId: J1 }]);
    expect(await within(t.section).findByText('Đã dừng dọn. Phần đã dọn không hoàn lại, phần còn lại giữ nguyên.')).toBeTruthy();
  });

  it('F13 R9: app đang tự nén (job_running) → theo dõi lượt đó, nói rõ lượt vừa yêu cầu không chạy', async () => {
    const t = await setup({ 'data.cleanup': fail('conflict', 'x', { reason: 'job_running', details: { jobId: J2 } }) });
    await t.start();
    expect(t.section.textContent).toContain('nên lượt vừa yêu cầu không chạy');
    await t.emit('done', 5, { result: result(kinds(5, 0, 0)) }, J2);
    expect(t.section.textContent).toContain('Đã nén 5 tệp transcript');
  });

  it('F13 R9, R4b: bản xem trước hết hạn, không có khoá audit, lỗi giữa chừng → câu riêng, xem trước lại được', async () => {
    let start: () => { jobId: string } = fail('conflict', 'x', { reason: 'plan_expired' });
    const t = await setup({ 'data.cleanup': () => start() });
    const confirm = async () => {
      const d = await t.dialog();
      await t.user.click(await within(d).findByRole('button', { name: 'Dọn 1.203 mục' }));
    };
    await confirm();
    expect((await within(t.section).findByRole('alert')).textContent).toBe('Bản xem trước đã hết hạn nên chưa dọn gì. Bấm "Dọn ngay" để xem lại.');
    start = fail('audit_unavailable', 'x', { reason: 'no_safe_storage' });
    await confirm();
    await waitFor(() => expect(within(t.section).getByRole('alert').textContent).toBe('Không dọn được vì app không dùng được khoá audit. Xem Settings › Bảo mật.'));
    start = () => ({ jobId: J1 });
    await t.start();
    await t.emit('failed', 3, { error: { code: 'internal', message: 'x' } });
    expect(within(t.section).getByRole('alert').textContent).toContain('Không dọn xong được (mã internal).');
  });
});

describe('Settings › Chung › Dọn dữ liệu: tuỳ chọn xoá nội dung transcript (T-12-41)', () => {
  const box = (t: Awaited<ReturnType<typeof setup>>) => within(t.section).getByRole<HTMLInputElement>('checkbox', { name: 'Cho phép xoá nội dung transcript cũ' });
  const purge = (t: Awaited<ReturnType<typeof setup>>) => t.settings.current().retention?.purgeTranscripts;

  it('F13 R9: mặc định tắt; bật thì lưu ngay với 90 ngày và không dọn gì', async () => {
    const t = await setup();
    expect(box(t).checked).toBe(false);
    expect(within(t.section).queryByRole('textbox', { name: PURGE_DAYS })).toBeNull();
    await t.user.click(box(t));
    await waitFor(() => expect(purge(t)).toEqual({ enabled: true, days: 90 }));
    expect((await within(t.section).findByRole<HTMLInputElement>('textbox', { name: PURGE_DAYS })).value).toBe('90');
    expect(t.calls('data.cleanup')).toEqual([]);
    await t.user.click(box(t));
    await waitFor(() => expect(purge(t)).toEqual({ enabled: false, days: 90 }));
  });

  it('F12 R14b: số ngày ngoài 7–3650 báo tại ô, không lưu; đang gõ chưa lưu thì chưa dọn được; lưu xong bản xem trước ghi số mới', async () => {
    const t = await setup({ 'data.cleanupPreview': () => plan(kinds(0, 4, 0)) });
    await t.user.click(box(t));
    const days = await within(t.section).findByRole<HTMLInputElement>('textbox', { name: PURGE_DAYS });
    const save = within(t.section).getByRole<HTMLButtonElement>('button', { name: 'Lưu số ngày' });
    for (const bad of ['6', '3651', '7.5', 'abc']) {
      await t.user.clear(days);
      await t.user.type(days, `${bad}{Enter}`);
      expect(days.getAttribute('aria-invalid')).toBe('true');
      expect(t.section.textContent).toContain('Số ngày phải là số nguyên từ 7 đến 3.650.');
      expect(save.disabled).toBe(true);
    }
    expect(purge(t)?.days).toBe(90);
    await t.user.clear(days);
    await t.user.type(days, '30');
    expect(t.action().getAttribute('aria-disabled')).toBe('true');
    expect(t.section.textContent).toContain('Lưu số ngày trước khi dọn.');
    await t.user.click(t.action());
    expect(t.calls('data.cleanupPreview')).toEqual([]);
    await t.user.click(save);
    await waitFor(() => expect(purge(t)).toEqual({ enabled: true, days: 30 }));
    await waitFor(() => expect(t.action().getAttribute('aria-disabled')).toBe('false'));
    const d = await t.dialog();
    await within(d).findByRole('table');
    expect(rows(d)[1]).toEqual(['Xoá nội dung transcript quá 30 ngày', '4', '4 MB']);
  });

  it('F12 R14b: lưu lỗi → báo mã, ô tick theo giá trị engine đang giữ', async () => {
    const t = await setup();
    t.engine.handle('settings.update', fail('internal', 'x'));
    await t.user.click(box(t));
    expect((await within(t.section).findByRole('alert')).textContent).toBe('Không lưu được (mã internal).');
    expect(box(t).checked).toBe(false);
  });

  it('F12 R13: tiếng Nhật đủ chuỗi; engine giả của bản dev chạy trọn xem trước → dọn → không còn gì', async () => {
    const t = await setup({}, 'ja');
    registerFakeAuditJobs(t.engine, { steps: 2, stepMs: 5, cleanup: kinds(2, 1, 1, 1) });
    const open = async () => {
      await t.user.click(within(t.section).getByRole('button', { name: '今すぐ整理…' }));
      return screen.findByRole('alertdialog', { name: '古いデータを整理しますか？' });
    };
    await t.user.click(await within(await open()).findByRole('button', { name: '5 件を整理' }));
    expect(await within(t.section).findByText(/トランスクリプト 2 件を圧縮しました/)).toBeTruthy();
    expect(t.section.textContent).toContain('トランスクリプト 1 件の内容を削除しました');
    expect(t.section.textContent).toContain('セッション 1 件の添付ファイルを削除しました');
    expect(await within(await open()).findByText('整理するデータはありません。')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/settings\.cleanup|cleanup\./);
  });
});

describe('Settings › Chung › Dọn dữ liệu: đính kèm (F18 R19, T-18-12)', () => {
  it('AC-18-15: mặc định 30 ngày; đổi số ngày thì chưa lưu chưa dọn được, lưu xong không đụng tuỳ chọn transcript, bản xem trước ghi số mới', async () => {
    const t = await setup({ 'data.cleanupPreview': () => plan(kinds(0, 0, 0, 2)) });
    const days = within(t.section).getByRole<HTMLInputElement>('textbox', { name: 'Giữ ảnh và file đính kèm sau khi session kết thúc (ngày)' });
    const save = within(t.section).getByRole<HTMLButtonElement>('button', { name: 'Lưu số ngày giữ đính kèm' });
    expect([days.value, save.disabled]).toEqual(['30', true]);
    await t.user.clear(days);
    await t.user.type(days, '0');
    expect([days.getAttribute('aria-invalid'), save.disabled]).toEqual(['true', true]);
    await t.user.clear(days);
    await t.user.type(days, '45');
    expect(t.action().getAttribute('aria-disabled')).toBe('true');
    await t.user.click(save);
    await waitFor(() => expect(t.settings.current().retention).toEqual({ purgeTranscripts: { enabled: false, days: 90 }, attachments: { days: 45 } }));
    await waitFor(() => expect(t.action().getAttribute('aria-disabled')).toBe('false'));
    const d = await t.dialog();
    await within(d).findByRole('table');
    expect(rows(d)[3]).toEqual(['Xoá ảnh và file đính kèm của session đã kết thúc quá 45 ngày', '2', '2 MB']);
    expect(d.textContent).toContain('Phần bị xoá không khôi phục được.');
  });

  it('AC-18-15: có session chưa xoá hết file → nói chưa dọn xong, tách khỏi số mục bị bỏ qua', async () => {
    const t = await setup();
    await t.start();
    await t.emit('done', 1203, { result: { kinds: [{ kind: 'attachments', items: 1, bytes: MB, skipped: 3, failed: 2 }] } });
    const text = t.section.textContent?.replace(/\u00a0/g, ' ');
    expect(text).toContain('Đã xoá đính kèm của 1 session (1 MB).');
    expect(text).toContain('Chưa dọn xong đính kèm của 2 session');
    expect(text).toContain('không xoá được: 1.');
  });
});
