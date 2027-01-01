// @vitest-environment jsdom
// T-13-16: "Xác minh chuỗi" và "Xuất JSONL" trong màn Audit (F13 R4, R6, §5, plan Q6, Q7) trên engine giả — tiến độ qua topic
// `audit`, Huỷ, ba dạng kết quả (AC-13-01, AC-13-02, AC-13-12 phần UI), chọn thư mục, transcript, lỗi, rời màn giữa chừng.
import { ApiFailure, BREAK_REASONS, apiError, type ApiParsedInput, type AuditJobEvent, type ExportResult, type VerifyResult } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { exportFileName, joinPath } from '../src/screens/audit/export-path.ts';
import { registerFakeAuditJobs } from '../src/screens/audit/fake-jobs.ts';
import { createFakeAudit } from '../src/screens/audit/fake.ts';
import { createFakeUsageReport } from '../src/screens/audit/fake-usage.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const WEB = FAKE_PROJECT_IDS.webShop;
const J1 = '01JJ0000000000000000000001';
const J2 = '01JJ0000000000000000000002';
type Kind = 'verify' | 'export';
type Picker = () => Promise<string | null>;
const holder = window as { aidev?: unknown };

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  delete holder.aidev;
});

const OK: VerifyResult = { status: 'ok', count: 1203, lastId: 1210, macUnverified: 0 };
/** Khoá cũ không còn giải mã được: 4 event chỉ kiểm được hash. */
const HASH_ONLY: VerifyResult = { ...OK, macUnverified: 4 };
const exported = (over: Partial<ExportResult> = {}): ExportResult => ({ path: 'D:\\out\\a.jsonl', count: 1203, bytes: 9, auditRecorded: true, ...over });
const fail = (...a: Parameters<typeof apiError>) => () => {
  throw new ApiFailure(apiError(...a));
};

async function setup(opts: { lng?: 'vi' | 'ja'; pick?: Picker; over?: FakeHandlers } = {}) {
  if (opts.pick) holder.aidev = { dialog: { pickFolder: opts.pick } };
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'audit', selectedProjectId: WEB } });
  const engine = createFakeEngine({
    handlers: {
      ...createFakeProjects().handlers, ...settings.handlers, ...createFakeAudit().handlers, ...createFakeUsageReport(),
      'audit.verify': () => ({ jobId: J1 }), 'audit.export': () => ({ jobId: J1 }), 'audit.cancel': () => ({ cancelled: true }), ...opts.over,
    },
  });
  await renderShellApp(opts.lng ?? 'vi', { engine });
  await screen.findByRole('table');
  const user = userEvent.setup();
  const emit = (kind: Kind, state: AuditJobEvent['state'], done: number, extra: object = {}, jobId = J1) =>
    act(async () => engine.emit('audit', [{ type: 'job', jobId, kind, state, progress: { done, total: 4000 }, ...extra } as AuditJobEvent]));
  return {
    engine, user, emit,
    click: (name: string) => user.click(screen.getByRole('button', { name })),
    calls: (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input),
    done: (kind: Kind, result: VerifyResult | ExportResult, jobId = J1) => emit(kind, 'done', 4000, { result }, jobId),
  };
}

const verifyPanel = () => screen.findByRole('region', { name: 'Xác minh chuỗi' });
const exportPanel = () => screen.findByRole('region', { name: 'Xuất JSONL' });
const button = (name: string) => screen.getByRole('button', { name });
const disabled = (name: string) => button(name).getAttribute('aria-disabled');
async function startVerify(t: Awaited<ReturnType<typeof setup>>) {
  await t.click('Xác minh chuỗi');
  await screen.findByRole('button', { name: 'Huỷ xác minh' });
}
async function startExport(t: Awaited<ReturnType<typeof setup>>) {
  if (!screen.queryByRole('region', { name: 'Xuất JSONL' })) await t.click('Xuất JSONL');
  await t.click('Chọn thư mục và xuất');
  await screen.findByRole('button', { name: 'Huỷ xuất' });
}

describe('Xác minh chuỗi (T-13-16)', () => {
  it('AC-13-12 (UI): tiến độ theo topic audit, Huỷ gửi đúng jobId → không có kết quả; focus về nút xác minh', async () => {
    const t = await setup();
    await startVerify(t);
    const bar = screen.getByRole('progressbar', { name: 'Đang xác minh chuỗi' });
    expect(bar.hasAttribute('value')).toBe(false); // chưa biết tổng
    await t.emit('verify', 'running', 1000);
    expect([bar.getAttribute('value'), bar.getAttribute('max')]).toEqual(['1000', '4000']);
    const panel = await verifyPanel();
    expect(panel.textContent).toContain('1.000 / 4.000 event');
    expect(within(panel).getByRole('status').textContent).toBe('Đang xác minh chuỗi'); // số đổi liên tục không vào vùng đọc
    await t.click('Huỷ xác minh');
    expect(t.calls('audit.cancel')).toEqual([{ jobId: J1 }]);
    expect(await within(panel).findByText('Đã huỷ xác minh, không có kết quả.')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(document.activeElement).toBe(button('Xác minh chuỗi'));
    await t.done('verify', OK); // kết quả tới muộn của job đã huỷ
    expect(panel.textContent).not.toContain('nguyên vẹn');
    expect(t.engine.subscriberCount('audit')).toBe(0);
  });

  it('AC-13-11, AC-13-12 (UI): kiểm đủ chữ ký → ✓ nguyên vẹn; còn event chỉ kiểm được hash → ⚠ nói rõ, không có ✓, kèm số event và giờ xong; chuỗi rỗng báo riêng', async () => {
    const t = await setup();
    await startVerify(t);
    await t.done('verify', HASH_ONLY);
    const panel = await verifyPanel();
    const status = within(panel).getByRole('status');
    expect(status.textContent).toBe('⚠ Chuỗi khớp, chưa kiểm được hết chữ ký: đã kiểm hash của 1.203 event, tới #1210.Số event chỉ kiểm được hash vì khoá cũ không còn giải mã được: 4.');
    expect(status.querySelector('.au-warn')).not.toBeNull();
    expect(status.querySelector('.au-ok')).toBeNull();
    const time = panel.querySelector('time') as HTMLTimeElement;
    expect(time.textContent).toMatch(/^Xong lúc .*\d/);
    expect(Math.abs(Date.parse(time.dateTime) - Date.now())).toBeLessThan(60_000);
    await startVerify(t);
    await t.done('verify', OK);
    expect(within(panel).getByRole('status').textContent).toBe('✓ Chuỗi nguyên vẹn: đã kiểm 1.203 event, tới #1210.Số event chỉ kiểm được hash vì khoá cũ không còn giải mã được: 0.');
    await startVerify(t);
    await t.done('verify', { status: 'ok', count: 0, lastId: 0, macUnverified: 0 });
    expect(within(panel).getByRole('status').textContent).toBe('✓ Chưa có event nào để xác minh.');
  });

  it('AC-13-01 (UI): gãy tại #id kèm lý do; đủ 7 lý do đều có câu giải thích', async () => {
    const t = await setup();
    const seen = new Set<string>();
    for (const reason of BREAK_REASONS) {
      await startVerify(t);
      await t.done('verify', { status: 'broken', count: 41, brokenAt: 42, reason });
      const text = within(await verifyPanel()).getByRole('status').textContent ?? '';
      expect(text).toMatch(new RegExp(`^✕ Chuỗi bị gãy tại #42\\.Lý do: [^.]{10,} \\(${reason}\\)Số event khớp chuỗi tới chỗ đó: 41\\.$`));
      expect(text).not.toContain('verify.reason');
      seen.add(text);
    }
    expect(seen.size).toBe(7);
  });

  it('AC-13-02 (UI): bị cắt sau #id theo file neo; mất hết event thì không ghi "sau #0"', async () => {
    const t = await setup();
    await startVerify(t);
    await t.done('verify', { status: 'truncated', count: 100, lastId: 100, anchorId: 105 });
    const panel = await verifyPanel();
    expect(panel.textContent).toContain('✕ Chuỗi bị cắt sau #100: file neo ghi từng có event #105.');
    await startVerify(t);
    await t.done('verify', { status: 'truncated', count: 0, lastId: 0, anchorId: 105 });
    expect(panel.textContent).toContain('Chuỗi không còn event nào, nhưng file neo ghi từng có event #105.');
    expect(panel.textContent).not.toContain('#0');
  });

  it('F13 R4: bấm hai lần chỉ chạy một job; chạy lại thì bỏ kết quả cũ ngay từ lúc bấm', async () => {
    let answer: (v: { jobId: string }) => void = () => {};
    const t = await setup({ over: { 'audit.verify': () => new Promise((r) => (answer = r)) } });
    await t.user.dblClick(button('Xác minh chuỗi'));
    expect(t.calls('audit.verify')).toHaveLength(1);
    expect(disabled('Xác minh chuỗi')).toBe('true');
    expect((await verifyPanel()).textContent).toBe('Đang chuẩn bị…');
    await act(async () => answer({ jobId: J1 }));
    await t.click('Xác minh chuỗi');
    expect(t.calls('audit.verify')).toHaveLength(1);
    await t.done('verify', OK);
    expect(disabled('Xác minh chuỗi')).toBe('false');
    await t.click('Xác minh chuỗi');
    expect((await verifyPanel()).textContent).toBe('Đang chuẩn bị…');
    expect(t.calls('audit.verify')).toHaveLength(2);
  });

  it('F13 R4: job xong trước cả câu trả lời của lệnh vẫn có kết quả; event của job khác, loại khác bị bỏ qua', async () => {
    let answer: (v: { jobId: string }) => void = () => {};
    const t = await setup({ over: { 'audit.verify': () => new Promise((r) => (answer = r)) } });
    await t.click('Xác minh chuỗi');
    await t.done('verify', { ...OK, count: 7 }, J2);
    await t.done('verify', OK);
    await act(async () => answer({ jobId: J1 }));
    expect((await verifyPanel()).textContent).toContain('đã kiểm 1.203 event');
    await t.click('Xác minh chuỗi');
    await act(async () => answer({ jobId: J1 }));
    await t.done('verify', OK, J2);
    await t.done('export', exported());
    expect(await screen.findByRole('progressbar')).toBeTruthy(); // kết quả của lần trước cũng không dùng lại
  });

  it('F13 R4: rời màn giữa chừng → job chạy tiếp; quay lại thấy tiến độ, xong lúc vắng mặt thì thấy kết quả', async () => {
    const t = await setup();
    const go = (name: string) => t.user.click(within(screen.getByRole('navigation')).getByRole('button', { name: new RegExp(`^${name}`) }));
    await startVerify(t);
    await go('Settings');
    expect(screen.queryByRole('progressbar')).toBeNull();
    await t.emit('verify', 'running', 2000);
    await go('Audit');
    expect((await verifyPanel()).textContent).toContain('2.000 / 4.000 event');
    await go('Settings');
    await t.done('verify', OK);
    await go('Audit');
    expect((await verifyPanel()).textContent).toContain('đã kiểm 1.203 event');
    expect(t.calls('audit.cancel')).toEqual([]);
  });

  it('F13 R4, R6: màn bị gỡ hẳn rồi dựng lại → vẫn theo dõi được cả hai job, khung xuất mở sẵn với kết quả', async () => {
    const t = await setup({ pick: async () => 'D:\\out', over: { 'audit.export': () => ({ jobId: J2 }) } });
    await startVerify(t);
    await startExport(t);
    cleanup();
    await t.emit('verify', 'running', 3000);
    await t.done('export', exported(), J2);
    await renderShellApp('vi', { engine: t.engine });
    expect((await verifyPanel()).textContent).toContain('3.000 / 4.000 event');
    expect((await exportPanel()).textContent).toContain('Đã xuất 1.203 event');
  });

  it('F13 R4: engine đang có job xác minh khác → theo dõi job đó và nói rõ lần này không chạy', async () => {
    const t = await setup({ over: { 'audit.verify': fail('conflict', 'x', { reason: 'job_running', details: { jobId: J2 } }) } });
    await startVerify(t);
    const other = 'Đã có một lần xác minh chạy từ trước nên không chạy thêm lần mới.';
    expect((await verifyPanel()).textContent).toContain(other);
    await t.click('Huỷ xác minh');
    expect(t.calls('audit.cancel')).toEqual([{ jobId: J2 }]);
    await startVerify(t);
    await t.done('verify', OK, J2);
    expect((await verifyPanel()).textContent).toMatch(/Đã có một lần xác minh chạy từ trước.*đã kiểm 1\.203 event/);
  });

  it('F13 R4: Huỷ lỗi → báo mã, huỷ lại được; engine không còn job → báo mất, chạy lại được, kết quả tới muộn vẫn nhận', async () => {
    let cancel: () => { cancelled: boolean } = fail('internal', 'x');
    const t = await setup({ over: { 'audit.cancel': () => cancel() } });
    await startVerify(t);
    await t.click('Huỷ xác minh');
    expect((await screen.findByRole('alert')).textContent).toBe('Không huỷ được (internal). Có thể thử lại.');
    cancel = () => ({ cancelled: false });
    await t.click('Huỷ xác minh');
    const panel = await verifyPanel();
    expect(await within(panel).findByText(/^Engine không còn chạy lần xác minh này/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(disabled('Xác minh chuỗi')).toBe('false');
    await t.done('verify', OK);
    expect(panel.textContent).toContain('đã kiểm 1.203 event');
  });

  it('F13 R4: đang huỷ thì không gửi huỷ lần hai; kết quả tới trước câu trả lời của lệnh huỷ thì giữ kết quả', async () => {
    let answer: (v: { cancelled: boolean }) => void = () => {};
    const t = await setup({ over: { 'audit.cancel': () => new Promise((r) => (answer = r)) } });
    await startVerify(t);
    await t.user.dblClick(button('Huỷ xác minh'));
    expect(disabled('Đang huỷ…')).toBe('true');
    expect(t.calls('audit.cancel')).toHaveLength(1);
    await t.done('verify', OK);
    await act(async () => answer({ cancelled: false }));
    expect((await verifyPanel()).textContent).toContain('đã kiểm 1.203 event');
  });

  it('F13 R4b: không có khoá audit → chỉ tới Settings › Bảo mật; job lỗi giữa chừng → báo mã lỗi', async () => {
    let start: () => { jobId: string } = fail('audit_unavailable', 'x', { reason: 'no_safe_storage' });
    const t = await setup({ over: { 'audit.verify': () => start() } });
    await t.click('Xác minh chuỗi');
    expect((await screen.findByRole('alert')).textContent).toBe('Không xác minh được vì app không dùng được khoá audit. Xem Settings › Bảo mật.');
    start = () => ({ jobId: J1 });
    await startVerify(t);
    expect(screen.queryByRole('alert')).toBeNull();
    await t.emit('verify', 'failed', 10, { error: { code: 'internal', message: 'SQLITE_CORRUPT' } });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Không xác minh được chuỗi (internal).');
  });
});

describe('Xuất JSONL (T-13-16)', () => {
  const pickTo = (dir: string | null) => vi.fn<Picker>().mockResolvedValue(dir);

  it('F13 R6, plan Q7: chọn thư mục → audit.export với bộ lọc đang chọn và đường dẫn ghép tên; xong hiện số event + đường dẫn', async () => {
    const t = await setup({ pick: pickTo('D:\\báo cáo') });
    await t.user.selectOptions(screen.getByRole('combobox', { name: 'Loại' }), 'policy_override');
    expect(button('Xuất JSONL').getAttribute('aria-expanded')).toBe('false');
    await startExport(t);
    const [input] = t.calls('audit.export') as ApiParsedInput<'audit.export'>[];
    expect(input).toMatchObject({ filter: { projectId: WEB, types: ['policy_override'] }, includeTranscripts: false });
    expect(input?.path).toMatch(/^D:\\báo cáo\\aidev-audit-\d{8}-\d{6}\.jsonl$/);
    const panel = await exportPanel();
    await t.emit('export', 'running', 500);
    expect(panel.textContent).toContain('500 / 4.000 event');
    await t.emit('export', 'running', 4000);
    expect(panel.textContent).toContain('Đã ghi hết event, đang hoàn tất file…');
    await t.done('export', exported({ path: 'D:\\báo cáo\\a\u202eb.jsonl' }));
    expect(within(panel).getByRole('status').textContent).toBe('✓ Đã xuất 1.203 event ra file: D:\\báo cáo\\a⟨U+202E⟩b.jsonl');
    expect(panel.querySelector('time')?.textContent).toMatch(/^Xong lúc/);
  });

  it('plan Q6: auditRecorded false → ghi rõ lần xuất không có trong lịch sử audit', async () => {
    const t = await setup({ pick: pickTo('D:\\') });
    await startExport(t);
    await t.done('export', exported({ auditRecorded: false }));
    expect((await exportPanel()).textContent).toContain('Lần xuất này không được ghi vào lịch sử audit vì app chưa ghi được bằng khoá audit.');
  });

  it('F13 R6: đóng hộp chọn thư mục → không xuất; bấm hai lần chỉ mở một hộp; hộp chọn lỗi → báo lỗi', async () => {
    let answer: (v: string | null) => void = () => {};
    const pick = vi.fn<Picker>(() => new Promise((r) => (answer = r)));
    const t = await setup({ pick });
    await t.click('Xuất JSONL');
    await t.user.dblClick(button('Chọn thư mục và xuất'));
    expect(pick).toHaveBeenCalledTimes(1);
    await act(async () => answer(null));
    expect(t.calls('audit.export')).toEqual([]);
    expect(disabled('Chọn thư mục và xuất')).toBe('false');
    expect(within(await exportPanel()).getByRole('status').textContent).toBe('');
    expect(screen.queryByRole('alert')).toBeNull(); // thôi chọn không phải là lỗi
    pick.mockRejectedValue(new Error('x'));
    await t.click('Chọn thư mục và xuất');
    expect((await screen.findByRole('alert')).textContent).toBe('Không xuất được (internal).');
  });

  it('F13 R6: "Kèm transcript" phải xác nhận — không đồng ý thì vẫn tắt, đồng ý thì includeTranscripts: true; focus về ô', async () => {
    const t = await setup({ pick: pickTo('D:\\out') });
    await t.click('Xuất JSONL');
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Kèm transcript' });
    await t.user.click(box);
    const ask = await screen.findByRole('alertdialog', { name: 'Kèm transcript vào file xuất?' });
    await t.user.click(within(ask).getByRole('button', { name: 'Không kèm' }));
    expect(box.checked).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(box));
    await t.user.click(box);
    await t.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Kèm transcript' }));
    expect(box.checked).toBe(true);
    await startExport(t);
    expect(t.calls('audit.export')[0]).toMatchObject({ includeTranscripts: true });
    await t.user.click(box);
    expect(box.checked).toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('F13 R6: Huỷ → không giữ file dở; trùng tên và thư mục không ghi được → câu báo riêng; job_running → theo dõi job có sẵn', async () => {
    let start: () => { jobId: string } = () => ({ jobId: J1 });
    const t = await setup({ pick: pickTo('D:\\out'), over: { 'audit.export': () => start() } });
    await startExport(t);
    await t.click('Huỷ xuất');
    expect((await exportPanel()).textContent).toContain('Đã huỷ xuất, không giữ lại file dở.');
    expect(document.activeElement).toBe(button('Chọn thư mục và xuất'));
    start = fail('conflict', 'x', { reason: 'path_exists' });
    await t.click('Chọn thư mục và xuất');
    expect((await screen.findByRole('alert')).textContent).toBe('Không xuất được vì trong thư mục đã có file cùng tên. Hãy thử lại.');
    start = fail('invalid_input', 'x', { reason: 'target_not_writable' });
    await t.click('Chọn thư mục và xuất');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Không ghi được vào thư mục đã chọn. Hãy chọn thư mục khác.'));
    start = fail('conflict', 'x', { reason: 'job_running', details: { jobId: J2 } });
    await startExport(t);
    expect((await exportPanel()).textContent).toContain('Đã có một lần xuất chạy từ trước nên lần vừa yêu cầu không chạy.');
  });

  it('F13 R6: khoảng ngày sai → không xuất được; xem báo cáo usage hoặc rời màn rồi quay lại vẫn thấy lần xuất', async () => {
    const pick = pickTo('D:\\out');
    const t = await setup({ pick });
    await t.click('Xuất JSONL');
    await t.user.type(screen.getByLabelText('Từ ngày'), '2026-12-09');
    await t.user.type(screen.getByLabelText('đến ngày'), '2026-12-08');
    expect(disabled('Chọn thư mục và xuất')).toBe('true');
    await t.click('Chọn thư mục và xuất');
    expect(pick).not.toHaveBeenCalled();
    await t.click('Xoá bộ lọc');
    await startExport(t);
    await t.click('Báo cáo usage');
    expect(screen.queryByRole('button', { name: 'Xuất JSONL' })).toBeNull();
    await t.click('Danh sách event');
    expect(await screen.findByRole('button', { name: 'Huỷ xuất' })).toBeTruthy();
    const nav = within(screen.getByRole('navigation'));
    await t.user.click(nav.getByRole('button', { name: /^Settings/ }));
    await t.done('export', exported());
    await t.user.click(nav.getByRole('button', { name: /^Audit/ }));
    expect((await exportPanel()).textContent).toContain('Đã xuất 1.203 event');
  });

  it('plan Q7: không có bridge desktop → ô nhập thư mục; trống thì không xuất', async () => {
    const t = await setup();
    await t.click('Xuất JSONL');
    expect(disabled('Bắt đầu xuất')).toBe('true');
    await t.user.type(screen.getByRole('textbox', { name: 'Thư mục lưu' }), ' /tmp/x ');
    await t.click('Bắt đầu xuất');
    await screen.findByRole('button', { name: 'Huỷ xuất' });
    expect((t.calls('audit.export')[0] as { path: string }).path).toMatch(/^\/tmp\/x\/aidev-audit-/);
  });

  it('plan Q7: tên file theo giờ địa phương, hợp lệ trên Windows; ghép với gốc ổ đĩa, thư mục mạng, dấu /', () => {
    const name = exportFileName(new Date(2026, 0, 9, 8, 5, 3));
    expect(name).toBe('aidev-audit-20260109-080503.jsonl');
    expect(joinPath('D:\\', name)).toBe(`D:\\${name}`);
    expect(joinPath('D:\\a b', name)).toBe(`D:\\a b\\${name}`);
    expect(joinPath('\\\\nas\\x', name)).toBe(`\\\\nas\\x\\${name}`);
    expect(joinPath('D:\\a/b', name)).toBe(`D:\\a/b\\${name}`);
    expect(joinPath('D:/a', name)).toBe(`D:/a/${name}`);
  });

  it('F12 R13: tiếng Nhật đủ chuỗi; engine giả của bản dev chạy trọn xác minh và xuất, file đã có → path_exists', async () => {
    const t = await setup({ lng: 'ja', pick: pickTo('D:\\out') });
    registerFakeAuditJobs(t.engine, { total: 4000, steps: 2, stepMs: 5, auditRecorded: false });
    await t.click('ハッシュ連鎖を検証');
    expect(await screen.findByText(/^ハッシュ連鎖は一致していますが、検証できない署名があります：#12400 まで 12,400 件/)).toBeTruthy();
    await t.click('JSONL をエクスポート');
    await t.click('フォルダーを選択してエクスポート');
    expect(await screen.findByText(/^4,000 件のイベントをエクスポートしました：/)).toBeTruthy();
    expect(screen.getByText(/^監査キーで記録できないため/)).toBeTruthy();
    const path = (t.calls('audit.export')[0] as { path: string }).path;
    await expect(t.engine.call('audit.export', { path })).rejects.toMatchObject({ error: { reason: 'path_exists' } });
    const { jobId } = await t.engine.call('audit.verify', {});
    await expect(t.engine.call('audit.verify', {})).rejects.toMatchObject({ error: { reason: 'job_running', details: { jobId } } });
    expect(await t.engine.call('audit.cancel', { jobId })).toEqual({ cancelled: true });
    expect(await t.engine.call('audit.cancel', { jobId })).toEqual({ cancelled: false });
  });
});
