// @vitest-environment jsdom
// T-13-25, T-13-26: hai mục và bộ lọc màn Audit ở sidebar (F13 R5); sidebar ẩn hoặc là lớp phủ (F16 R15) → nút "Bộ lọc (N)" ở đầu màn.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { createFakeAudit } from '../src/screens/audit/fake.ts';
import { EMPTY_DRAFT, countFilters } from '../src/screens/audit/filter.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp, setWindowWidth } from './shell/helpers.tsx';

beforeAll(installDomStubs);
beforeEach(() => setWindowWidth(1280, false));
afterEach(cleanup);

async function open(width: number, lng: 'vi' | 'ja' = 'vi') {
  setWindowWidth(width, false);
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'audit', selectedProjectId: FAKE_PROJECT_IDS.webShop } });
  const engine = createFakeEngine({ handlers: { ...createFakeProjects().handlers, ...settings.handlers, ...createFakeAudit().handlers } });
  await renderShellApp(lng, { engine });
  await screen.findByRole('table');
  return userEvent.setup();
}

const main = () => within(screen.getByRole('main'));
const sidebar = () => screen.queryByRole('complementary');
const group = () => within(sidebar() as HTMLElement).getByRole('group', { name: 'Bộ lọc' });
const item = (name: string) => within(within(sidebar() as HTMLElement).getByRole('region', { name: 'Nội dung màn Audit' })).getByRole('button', { name });
const button = (name: string) => main().getByRole('button', { name });

describe('F13 R5: bộ lọc Audit ở sidebar (T-13-25)', () => {
  it('cửa sổ rộng: bộ lọc nằm trong sidebar, khung chính không có bộ lọc và không có nút "Bộ lọc"; xem báo cáo usage rồi quay lại còn nguyên bộ lọc', async () => {
    const user = await open(1280);
    expect(within(group()).getByRole('combobox', { name: 'Project của màn này' })).toBeTruthy();
    expect(main().queryByRole('group', { name: 'Bộ lọc' })).toBeNull();
    expect(main().queryByRole('button', { name: /^Bộ lọc/ })).toBeNull();
    await user.selectOptions(within(group()).getByRole('combobox', { name: 'Actor' }), 'agent');
    await user.click(item('Báo cáo usage'));
    expect(screen.queryByRole('group', { name: 'Bộ lọc' })).toBeNull();
    await user.click(item('Danh sách event'));
    expect((within(group()).getByRole('combobox', { name: 'Actor' }) as HTMLSelectElement).value).toBe('agent');
  });

  it('F13 §5: hai mục ở sidebar, mục đang mở có dấu; cửa sổ rộng thì khung chính không lặp lại nút đổi', async () => {
    const user = await open(1280);
    const current = () => [item('Danh sách event'), item('Báo cáo usage')].map((b) => b.getAttribute('aria-current'));
    expect(current()).toEqual(['page', null]);
    expect(main().queryByRole('button', { name: 'Báo cáo usage' })).toBeNull();
    await user.click(item('Báo cáo usage'));
    expect(current()).toEqual([null, 'page']);
    expect(document.activeElement).toBe(item('Báo cáo usage'));
    expect(await main().findByRole('heading', { name: 'Báo cáo usage' })).toBeTruthy();
    expect(main().queryByRole('button', { name: 'Quay lại danh sách event' })).toBeNull();
    // Ẩn sidebar khi đang xem báo cáo: vẫn có đường về danh sách.
    await user.keyboard('{Control>}b{/Control}');
    await user.click(button('Quay lại danh sách event'));
    expect(await main().findByRole('table')).toBeTruthy();
  });

  it('cửa sổ hẹp: chọn mục trong lớp phủ → lớp phủ đóng, focus về nút đổi ở đầu màn', async () => {
    const user = await open(1000);
    await user.click(button('Bộ lọc'));
    await user.click(item('Báo cáo usage'));
    expect(sidebar()).toBeNull();
    expect(document.activeElement).toBe(button('Quay lại danh sách event'));
    await user.click(button('Quay lại danh sách event'));
    expect(document.activeElement).toBe(button('Báo cáo usage'));
  });

  it('F13 R7: các ô chọn của báo cáo ở sidebar; cửa sổ hẹp mở bằng nút "Tuỳ chọn báo cáo", ngày ngược thì khung chính báo khi sidebar ẩn', async () => {
    const user = await open(1000);
    await user.click(button('Báo cáo usage'));
    expect(main().queryByRole('group', { name: 'Tuỳ chọn báo cáo' })).toBeNull();
    expect(main().queryByRole('button', { name: /^Bộ lọc/ })).toBeNull();
    await user.click(button('Tuỳ chọn báo cáo'));
    const options = within(within(sidebar() as HTMLElement).getByRole('group', { name: 'Tuỳ chọn báo cáo' }));
    expect(document.activeElement).toBe(options.getByRole('combobox', { name: 'Nhóm theo' }));
    await user.clear(options.getByLabelText('Từ ngày'));
    await user.type(options.getByLabelText('Từ ngày'), '2026-12-09');
    await user.clear(options.getByLabelText('đến ngày'));
    await user.type(options.getByLabelText('đến ngày'), '2026-12-08');
    expect(options.getByRole('alert')).toBeTruthy();
    expect(main().queryByRole('alert')).toBeNull();
    await user.keyboard('{Escape}');
    expect(main().getByRole('alert').textContent).toBe('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  });

  it('cửa sổ rộng, sidebar ẩn bằng Ctrl+B: có nút "Bộ lọc", bấm thì sidebar hiện lại và focus vào ô đầu', async () => {
    const user = await open(1280);
    await user.keyboard('{Control>}b{/Control}');
    expect(sidebar()).toBeNull();
    await user.click(button('Bộ lọc'));
    expect(document.activeElement).toBe(within(group()).getByRole('combobox', { name: 'Project của màn này' }));
    expect(main().queryByRole('button', { name: /^Bộ lọc/ })).toBeNull();
  });

  it('cửa sổ hẹp: nút mở / đóng lớp phủ; bấm và chọn trong lớp phủ không làm nó đóng; nút ghi số bộ lọc; Esc đóng', async () => {
    const user = await open(1000);
    expect(sidebar()).toBeNull();
    expect(button('Bộ lọc').getAttribute('aria-expanded')).toBe('false');
    await user.click(button('Bộ lọc'));
    expect(button('Bộ lọc').getAttribute('aria-expanded')).toBe('true');
    await user.click(within(group()).getByRole('checkbox', { name: 'Mọi project' }));
    await user.selectOptions(within(group()).getByRole('combobox', { name: 'Loại' }), 'policy_override');
    expect(sidebar()).toBeTruthy();
    expect(button('Bộ lọc (2)')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(sidebar()).toBeNull();
    // Bấm nút khi lớp phủ đang mở là đóng, không phải đóng rồi mở lại.
    await user.click(button('Bộ lọc (2)'));
    expect(sidebar()).toBeTruthy();
    await user.click(button('Bộ lọc (2)'));
    expect(sidebar()).toBeNull();
  });

  it('khoảng ngày ngược: lỗi cạnh ô nhập; sidebar ẩn thì khung chính báo thay', async () => {
    const user = await open(1000);
    await user.click(button('Bộ lọc'));
    await user.type(screen.getByLabelText('Từ ngày'), '2026-12-09');
    await user.type(screen.getByLabelText('đến ngày'), '2026-12-08');
    await waitFor(() => expect(within(group()).getByRole('alert')).toBeTruthy());
    expect(main().queryByRole('alert')).toBeNull();
    await user.keyboard('{Escape}');
    expect(main().getByRole('alert').textContent).toBe('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
    expect(button('Bộ lọc (1)')).toBeTruthy();
  });

  it('F12 R13: tiếng Nhật có số bộ lọc trên nút', async () => {
    const user = await open(1000, 'ja');
    await user.click(button('フィルター'));
    await user.click(screen.getByRole('checkbox', { name: 'すべてのプロジェクト' }));
    expect(button('フィルター（1）')).toBeTruthy();
  });

  it('countFilters: mỗi bộ lọc một, khoảng ngày tính là một', () => {
    expect(countFilters(EMPTY_DRAFT)).toBe(0);
    expect(countFilters({ ...EMPTY_DRAFT, to: '2026-12-08' })).toBe(1);
    expect(countFilters({ allProjects: true, session: { id: 's', seq: 1, title: 'a' }, type: 'decision', actor: 'user', from: '2026-12-01', to: '2026-12-08' })).toBe(5);
  });
});
