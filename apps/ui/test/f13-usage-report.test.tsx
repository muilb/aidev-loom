// @vitest-environment jsdom
// T-13-17: Báo cáo usage trong màn Audit (F13 R7, §5) trên engine giả — nhóm theo, khoảng ngày, bảng token + chi phí
// (AC-13-05, AC-13-14), nhóm bị cắt, phần Jev, Memory có nhãn "ước lượng" (AC-15-30), trạng thái tải / rỗng / lỗi.
import { ApiFailure, apiError, type ApiParsedInput, type UsageReport, type UsageRow } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeAudit } from '../src/screens/audit/fake.ts';
import { createFakeUsageReport, type FakeTurn, type FakeUsageData } from '../src/screens/audit/fake-usage.ts';
import { dayKey } from '../src/i18n/day.ts';
import { cutTurns, defaultUsageDraft, parseWorkflowKey, toUsageRange } from '../src/screens/audit/usage-model.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const GONE = '01JF0000000000000000000009';
type ReportInput = ApiParsedInput<'usage.report'>;

beforeAll(installDomStubs);
afterEach(cleanup);

/** Intl chèn khoảng trắng không ngắt (U+00A0, U+202F) trước đơn vị: đổi về dấu cách để so. */
const plain = (s: string | null | undefined) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');
const turn = (over: Partial<FakeTurn> = {}): FakeTurn => ({
  ts: Date.now(), projectId: WEB, workflow: { source: 'built-in', id: 'implement' }, provider: 'claude',
  input: 1000, output: 100, cacheRead: 500, cacheWrite: 200, costUsd: 0.5, ...over,
});
const usageRow = (over: Partial<UsageRow>): UsageRow => ({ key: '', turns: 0, budgetTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: null, turnsWithoutCost: 0, ...over });

async function setup(opts: { lng?: 'vi' | 'ja'; data?: FakeUsageData; over?: FakeHandlers } = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'audit', selectedProjectId: WEB } });
  const engine = createFakeEngine({
    handlers: { ...createFakeProjects().handlers, ...settings.handlers, ...createFakeAudit().handlers, ...createFakeUsageReport(opts.data), ...opts.over },
  });
  await renderShellApp(opts.lng ?? 'vi', { engine });
  const user = userEvent.setup();
  const calls = () => engine.calls.filter((c) => c.name === 'usage.report').map((c) => c.input as ReportInput);
  // Lần dựng App đầu tiên của file nạp màn lazy, máy CI Windows có thể mất hơn 1 s mặc định (như `app.test.tsx`).
  await user.click(await screen.findByRole('button', { name: opts.lng === 'ja' ? '使用量レポート' : 'Báo cáo usage' }, { timeout: 5000 }));
  return {
    engine,
    user,
    calls,
    groupBy: (value: string) => user.selectOptions(screen.getByRole('combobox', { name: 'Nhóm theo' }), value),
  };
}

const table = (name = 'Token và chi phí') => screen.findByRole('table', { name });
/** Chữ từng ô mỗi dòng, gồm cả ô tên (`rowheader`), bỏ dòng tiêu đề. */
const cells = (t: HTMLElement) => within(t).getAllByRole('row').slice(1).map((r) => Array.from(r.children, (c) => plain(c.textContent)));
const names = async () => cells(await table()).map((r) => r[0]);

describe('Báo cáo usage (T-13-17)', () => {
  it('AC-13-05: nhóm theo project, 7 ngày gần nhất → tên project thay id, đủ token tính budget + 4 loại token thô, dòng Tổng khớp tổng mọi lượt', async () => {
    const t = await setup({ data: { turns: [turn(), turn({ input: 3_000_000 }), turn({ projectId: API, input: 5000 }), turn({ projectId: null }), turn({ projectId: GONE, input: 10, cacheRead: 0 })] } });
    const el = await table();
    expect(within(el).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Project', 'Lượt', 'Tính vào budget', 'Input (gồm cache)', 'Output', 'Đọc cache', 'Ghi cache', 'Chi phí (ước tính)']);
    expect(cells(el)).toEqual([
      ['Tổng', '5', '3.005.710', '3.007.010', '500', '2.000', '1.000', '2,50 US$'],
      ['web-shop', '2', '3.000.300', '3.001.000', '200', '1.000', '400', '1,00 US$'],
      ['api', '1', '4.650', '5.000', '100', '500', '200', '0,50 US$'],
      ['không thuộc project', '1', '650', '1.000', '100', '500', '200', '0,50 US$'],
      [`project đã gỡ ${GONE}`, '1', '110', '10', '100', '0', '200', '0,50 US$'],
    ]);
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
    expect(t.calls()).toEqual([{ groupBy: 'project', range: { from, to: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 1 } }]);
  });

  it('F13 R7: thanh so sánh dài theo nhóm lớn nhất; dòng Tổng không có thanh, nhóm 0 token để trống', async () => {
    const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    await setup({ data: { turns: [turn({ ...zero, input: 4000 }), turn({ ...zero, input: 1000, projectId: API }), turn({ ...zero, projectId: null })] } });
    const bars = within(await table()).getAllByRole('row').slice(1).map((r) => r.querySelector('.au-usage-bar'));
    expect(bars.map((b) => (b ? ((b.firstElementChild as HTMLElement | null)?.style.width ?? 'trống') : null))).toEqual([null, '100%', '25%', 'trống']);
    expect(bars[1]?.getAttribute('aria-hidden')).toBe('true');
  });

  it('AC-13-14: lượt Claude và Codex → chi phí của Codex là "—", tổng ghi "chưa gồm N lượt không có chi phí"', async () => {
    const codex = { provider: 'codex', costUsd: null };
    const t = await setup({ data: { turns: [turn({ input: 9000 }), turn({ costUsd: 1.25 }), turn(codex), turn(codex), turn(codex)] } });
    await table();
    await t.groupBy('provider');
    await waitFor(async () => expect((await names()).slice(1)).toEqual(['Claude', 'Codex']));
    const cost = cells(await table()).map((r) => r[7]);
    expect(cost).toEqual(['1,75 US$chưa gồm 3 lượt không có chi phí', '1,75 US$', '—']);
    // Một project có cả hai loại lượt: số tiền của dòng cũng ghi phần chưa gồm.
    await t.groupBy('project');
    await waitFor(async () => expect((await names()).slice(1)).toEqual(['web-shop']));
    expect(cells(await table())[1]?.[7]).toBe('1,75 US$chưa gồm 3 lượt không có chi phí');
  });

  it('AC-13-14: không lượt nào có chi phí → tổng "—" kèm số lượt; mọi lượt có chi phí → không ghi chú; chi phí dưới 1 cent không hiện thành 0', async () => {
    await setup({ data: { turns: [turn({ costUsd: null })] } });
    expect(cells(await table()).map((r) => r[7])).toEqual(['—chưa gồm 1 lượt không có chi phí', '—']);
    cleanup();
    await setup({ data: { turns: [turn({ costUsd: 0.004 })] } });
    expect(cells(await table()).map((r) => r[7])).toEqual(['< 0,01 US$', '< 0,01 US$']);
  });

  it('AC-13-05: nhóm theo workflow → id + nguồn; workflow của project kèm tên project; khoá "project::<id>" hiện như nhóm thường', async () => {
    const own = (projectId: string | null, input: number) => turn({ projectId, input, workflow: { source: 'project', id: 'fix-ticket' } });
    const t = await setup({ data: { turns: [own(WEB, 9000), own(API, 8000), own(null, 7000), turn({ input: 6000 }), turn({ input: 5000, workflow: { source: 'user', id: 'a\u202eb' } }), turn({ input: 4000, workflow: null })] } });
    await table();
    await t.groupBy('workflow');
    await waitFor(async () => expect(await names()).toEqual([
      'Tổng', 'fix-ticketproject: web-shop', 'fix-ticketproject: api', 'fix-ticketproject: không thuộc project', 'implementbuilt-in', 'a⟨U+202E⟩bcủa tôi', 'Không rõ workflow',
    ]));
  });

  it('AC-13-05: nhóm theo ngày → ngày địa phương theo Intl, tăng dần', async () => {
    const at = (d: number) => new Date(2026, 11, d, 0, 30).getTime();
    const t = await setup({ data: { turns: [turn({ ts: at(8), input: 9000 }), turn({ ts: at(7) })] } });
    await t.user.clear(await screen.findByLabelText('Từ ngày'));
    await t.user.type(screen.getByLabelText('Từ ngày'), '2026-12-01');
    await t.user.clear(screen.getByLabelText('đến ngày'));
    await t.user.type(screen.getByLabelText('đến ngày'), '2026-12-08');
    await t.groupBy('day');
    await waitFor(() => expect(t.calls().at(-1)).toEqual({ groupBy: 'day', range: { from: new Date(2026, 11, 1).getTime(), to: new Date(2026, 11, 9).getTime() - 1 } }));
    const el = await table();
    const times = Array.from(el.querySelectorAll('time'));
    expect(times.map((x) => x.getAttribute('datetime'))).toEqual(['2026-12-07', '2026-12-08']);
    expect(times.map((x) => x.textContent)).toEqual([7, 8].map((d) => new Intl.DateTimeFormat('vi-VN', { weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(2026, 11, d))));
  });

  it('F13 R7: khoảng ngày ngược → báo lỗi, không gọi engine; nhóm theo ngày quá 366 ngày → báo riêng, đổi cách nhóm thì xem được', async () => {
    const t = await setup();
    await table();
    const n = t.calls().length;
    const to = screen.getByLabelText('đến ngày');
    await t.user.clear(to);
    await t.user.type(to, '2020-01-01');
    expect((await screen.findByRole('alert')).textContent).toBe('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
    expect(to.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('Đang tải…')).toBeNull();
    expect(t.calls().slice(n).filter((c) => c.range.to < c.range.from)).toEqual([]);
    await t.user.clear(to);
    await t.user.clear(screen.getByLabelText('Từ ngày'));
    await table();
    expect(t.calls().at(-1)?.range.from).toBe(0);
    await t.groupBy('day');
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Nhóm theo ngày chỉ xem được tối đa 366 ngày\./);
    expect(t.calls().some((c) => c.groupBy === 'day')).toBe(false);
    await t.groupBy('provider');
    await table();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('INV-11: đủ 500 dòng mà tổng lượt của các dòng nhỏ hơn total → báo số lượt không có trong bảng; đúng 500 nhóm thì không báo', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => turn({ workflow: { source: 'user', id: `w${i}` }, input: 10_000 - i }));
    const t = await setup({ data: { turns: [...many(502), turn({ workflow: { source: 'user', id: 'w501' }, input: 1000 })] } });
    await table();
    expect(screen.queryByText(/^Chỉ hiện 500/)).toBeNull();
    await t.groupBy('workflow');
    expect(await screen.findByText('Chỉ hiện 500 nhóm dùng nhiều token nhất; 2 lượt của các nhóm khác không có trong bảng. Dòng Tổng vẫn tính đủ mọi lượt.')).toBeTruthy();
    expect(within(await table()).getAllByRole('row')).toHaveLength(502);
    expect(cells(await table())[0]?.[1]).toBe('503');
  }, 20_000);

  it('F13 R7: phần Jev — số lần gọi, token vào, tỉ lệ theo nguồn, độ trễ; điểm chưa gọi provider → "—"', async () => {
    const jev: UsageReport['jev']['byPoint'] = [
      { point: 'approval.scope_drift', calls: 40, inputTokens: 61_200, sources: { jev: 30, human: 5, default: 1, memo: 4 }, p50Ms: 640, p95Ms: 2150 },
      { point: 'step:chon-huong', calls: 1, inputTokens: 0, sources: { jev: 0, human: 1, default: 0, memo: 0 }, p50Ms: null, p95Ms: null },
    ];
    await setup({ data: { turns: [turn()], jev } });
    const el = await table('Jev');
    expect(within(el).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Điểm', 'Số lần gọi', 'Token vào', 'Jev', 'Người chọn', 'Mặc định', 'Nhớ từ lần trước', 'Độ trễ p50', 'Độ trễ p95']);
    expect(cells(el)).toEqual([
      ['Thay đổi vượt phạm vi taskapproval.scope_drift', '40', '61.200', '75%30 lần', '12,5%5 lần', '2,5%1 lần', '10%4 lần', '640 mili giây', '2,2 giây'],
      ['step:chon-huong', '1', '0', '0%0 lần', '100%1 lần', '0%0 lần', '0%0 lần', '—', '—'],
    ]);
  });

  it('AC-15-30: Memory — phần chèn, đọc và tỉ lệ ghi "ước lượng"; consolidator và Jev ghi "đo chính xác"', async () => {
    await setup({ data: { turns: [turn()], memory: { injectTokensEst: 18_400, readTokensEst: 5200, consolidateTokens: 700, decisionTokens: 3900, shareOfBudgetTokens: 0.0004 } } });
    expect(cells(await table('Memory'))).toEqual([
      ['Memory chèn vào prompt', '18.400', 'ước lượng'],
      ['Agent đọc file memory', '5.200', 'ước lượng'],
      ['Bước ghi nhớ', '700', 'đo chính xác'],
      ['Jev cho memory (điểm memory.*)', '3.900', 'đo chính xác'],
      ['Tỉ lệ trên tổng token tính vào budget', '< 0,1%', 'ước lượng'],
    ]);
  });

  it('F13 R7: đang tải → rỗng; lỗi → mã lỗi, "Thử lại" đọc lại được', async () => {
    let release: () => void = () => {};
    let mode: 'wait' | 'fail' | 'ok' = 'wait';
    const ok = createFakeUsageReport({ turns: [] })['usage.report'];
    const t = await setup({
      over: {
        'usage.report': async (input) => {
          if (mode === 'wait') await new Promise<void>((r) => (release = r));
          if (mode === 'fail') throw new ApiFailure(apiError('internal', 'x'));
          return ok(input);
        },
      },
    });
    expect(await screen.findByText('Đang tải…')).toBeTruthy();
    release();
    expect(await screen.findByText('Không có lượt agent nào trong khoảng ngày này.')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Token và chi phí' })).toBeNull();
    expect(screen.getByText('Không có quyết định nào trong khoảng ngày này.')).toBeTruthy();
    expect(cells(await table('Memory')).at(-1)?.[1]).toBe('—');
    mode = 'fail';
    await t.groupBy('provider');
    expect((await screen.findByRole('alert')).textContent).toContain('Không tải được báo cáo usage (internal).');
    mode = 'ok';
    await t.user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Không có lượt agent nào trong khoảng ngày này.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('F13 R5, R7: mở báo cáo rồi quay lại → bộ lọc event còn nguyên, focus vẫn ở mục vừa bấm; mở lại báo cáo giữ cách nhóm đã chọn', async () => {
    const t = await setup();
    const back = screen.getByRole('button', { name: 'Danh sách event' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Báo cáo usage' }));
    expect(screen.queryByRole('group', { name: 'Bộ lọc' })).toBeNull();
    await t.user.click(back);
    await t.user.selectOptions(await screen.findByRole('combobox', { name: 'Loại' }), 'policy_override');
    await t.user.click(screen.getByRole('button', { name: 'Báo cáo usage' }));
    await t.groupBy('provider');
    await t.user.click(screen.getByRole('button', { name: 'Danh sách event' }));
    expect(((await screen.findByRole('combobox', { name: 'Loại' })) as HTMLSelectElement).value).toBe('policy_override');
    expect(within(await screen.findByRole('table')).getAllByRole('row')).toHaveLength(3);
    await t.user.click(screen.getByRole('button', { name: 'Báo cáo usage' }));
    expect((screen.getByRole('combobox', { name: 'Nhóm theo' }) as HTMLSelectElement).value).toBe('provider');
  });

  it('F13 R7: đóng rồi mở lại báo cáo → đọc lại engine, hiện số mới (không giữ số đã cache)', async () => {
    let turns = [turn()];
    const t = await setup({ over: { 'usage.report': (input) => createFakeUsageReport({ turns })['usage.report'](input) } });
    expect(cells(await table())[0]?.[1]).toBe('1');
    turns = [turn(), turn(), turn()];
    await t.user.click(screen.getByRole('button', { name: 'Danh sách event' }));
    await t.user.click(screen.getByRole('button', { name: 'Báo cáo usage' }));
    await waitFor(async () => expect(cells(await table())[0]?.[1]).toBe('3'));
    expect(t.calls()).toHaveLength(2);
  });

  it('F13 R7: chạy thêm một lượt ở màn khác rồi quay lại màn Audit → báo cáo hiện số mới; đang ở màn khác thì không đọc', async () => {
    let turns = [turn()];
    const t = await setup({ over: { 'usage.report': (input) => createFakeUsageReport({ turns })['usage.report'](input) } });
    expect(cells(await table())[0]?.[1]).toBe('1');
    const nav = within(screen.getByRole('navigation'));
    await t.user.click(nav.getByRole('button', { name: 'Projects' }));
    turns = [turn(), turn()];
    expect(t.calls()).toHaveLength(1);
    await t.user.click(nav.getByRole('button', { name: 'Audit' }));
    await waitFor(async () => expect(cells(await table())[0]?.[1]).toBe('2'));
    expect(t.calls()).toHaveLength(2);
  });

  it('F13 R7: hai project cùng tên → kèm đường dẫn; ký tự ẩn trong tên thấy được', async () => {
    const projects = [...defaultFakeProjects(), fakeProject({ id: GONE, name: 'api', path: 'E:\\cu\\api' })].map((p) => (p.id === WEB ? { ...p, name: 'web\u200bshop' } : p));
    await setup({ data: { turns: [turn({ input: 9000 }), turn({ projectId: API, input: 8000 }), turn({ projectId: GONE })] }, over: { 'projects.list': () => ({ items: projects.map((project) => ({ project, running: 0, waiting: 0 })) }) } });
    await waitFor(async () => expect((await names()).slice(1)).toEqual(['web⟨U+200B⟩shop', 'apiD:\\repos\\api', 'apiE:\\cu\\api']));
  });

  it('AC-13-14: tiếng Nhật đủ chuỗi (nút, cột, tổng, ghi chú chi phí, nhãn ước lượng)', async () => {
    await setup({ lng: 'ja', data: { turns: [turn(), turn({ provider: 'codex', costUsd: null })] } });
    const el = await table('トークンと費用');
    expect(within(el).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['プロジェクト', 'ターン数', '予算計上分', '入力（キャッシュ込み）', '出力', 'キャッシュ読み取り', 'キャッシュ書き込み', '費用（概算）']);
    expect(cells(el)[0]?.[0]).toBe('合計');
    expect(cells(el)[0]?.[7]).toBe('$0.50費用不明の 1 ターンを含まない');
    expect(cells(await table('メモリ')).map((r) => r[2])).toEqual(['推定', '推定', '実測', '実測', '推定']);
  });
});

describe('usage-model (T-13-17)', () => {
  it('INV-11: cutTurns cần cả hai điều kiện — đủ 500 dòng và tổng lượt nhỏ hơn total', () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => usageRow({ key: `k${i}`, turns: 2 }));
    expect(cutTurns({ rows: rows(500), total: usageRow({ turns: 1000 }) })).toBe(0);
    expect(cutTurns({ rows: rows(500), total: usageRow({ turns: 1007 }) })).toBe(7);
    expect(cutTurns({ rows: rows(499), total: usageRow({ turns: 1007 }) })).toBe(0);
  });

  it('F13 R7: parseWorkflowKey tách nguồn, id project; dạng lạ giữ nguyên khoá', () => {
    expect(parseWorkflowKey('')).toEqual({ kind: 'none' });
    expect(parseWorkflowKey('built-in:implement')).toEqual({ kind: 'app', source: 'built-in', id: 'implement' });
    expect(parseWorkflowKey('user:a:b')).toEqual({ kind: 'app', source: 'user', id: 'a:b' });
    expect(parseWorkflowKey(`project:${WEB}:a`)).toEqual({ kind: 'project', projectId: WEB, id: 'a' });
    expect(parseWorkflowKey('project::a')).toEqual({ kind: 'project', projectId: '', id: 'a' });
    expect(parseWorkflowKey(':a')).toEqual({ kind: 'raw', key: ':a' });
  });

  it('F13 R7: khoảng ngày — mặc định 7 ngày gồm hôm nay (qua đầu tháng), ô trống = không giới hạn đầu / tới hết hôm nay, trần 366 ngày chỉ cho nhóm ngày', () => {
    const now = new Date(2026, 2, 3, 15);
    expect(defaultUsageDraft(now)).toEqual({ groupBy: 'project', from: '2026-02-25', to: '2026-03-03' });
    expect(dayKey(new Date(2026, 0, 9))).toBe('2026-01-09');
    expect(toUsageRange({ groupBy: 'project', from: '', to: '' }, now)).toEqual({ ok: true, range: { from: 0, to: new Date(2026, 2, 4).getTime() - 1 } });
    expect(toUsageRange({ groupBy: 'day', from: '2025-03-03', to: '2026-03-03' }, now).ok).toBe(true);
    expect(toUsageRange({ groupBy: 'day', from: '2025-03-01', to: '2026-03-03' }, now)).toEqual({ ok: false, error: 'rangeTooLong' });
    expect(toUsageRange({ groupBy: 'project', from: '2025-03-01', to: '2026-03-03' }, now).ok).toBe(true);
    expect(toUsageRange({ groupBy: 'project', from: '2026-03-03', to: '2026-03-03' }, now).ok).toBe(true);
    expect(toUsageRange({ groupBy: 'project', from: '2026-03-04', to: '2026-03-03' }, now)).toEqual({ ok: false, error: 'rangeInvalid' });
  });
});
