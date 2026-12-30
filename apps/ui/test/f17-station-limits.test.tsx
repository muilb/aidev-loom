// @vitest-environment jsdom
// Settings › Trạm: địa chỉ trạm và bốn giá trị của máy này (F12 R26, F17 R12, R13; T-17-22).
import { DEFAULT_BOARD_SETTINGS, type BoardSettings } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { FAKE_JOINED } from '../src/screens/board/fake-data.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { checkStation } from '../src/screens/settings/station-model.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const SLOW = { timeout: 5000 };
const BOARD: BoardSettings = { ...DEFAULT_BOARD_SETTINGS, address: 'https://tram.test:8443', joined: FAKE_JOINED };

beforeAll(installDomStubs);
afterEach(cleanup);

function setup(lng: 'vi' | 'ja' = 'vi') {
  const base = defaultFakeSettings(lng);
  const settings = createFakeSettings({ ...base, board: BOARD, ui: { ...base.ui, lastScreen: 'settings', settings: { category: 'station' } } });
  const engine = createDevEngine();
  for (const [name, handler] of Object.entries(settings.handlers)) engine.handle(name as never, handler as never);
  const sent = () => engine.calls.filter((c) => c.name === 'settings.update' && 'board' in (c.input as object)).map((c) => (c.input as { board: unknown }).board);
  return { engine, settings, sent, user: userEvent.setup() };
}

describe('checkStation', () => {
  it('chỉ gửi giá trị đã đổi; giờ qua nửa đêm hợp lệ, hai giờ bằng nhau thì không', () => {
    expect(checkStation({ level: 0, allDay: false, from: '22:00', to: '06:00' }, BOARD)).toEqual({ invalid: new Set(), patch: { level: 0, hours: { from: '22:00', to: '06:00' } } });
    expect([...checkStation({ allDay: false, from: '08:00', to: '08:00' }, BOARD).invalid]).toEqual(['hours']);
    expect([...checkStation({ allDay: false, from: '' }, BOARD).invalid]).toEqual(['hours']);
  });

  it('ô ngoài khoảng → ô đó sai', () => {
    expect([...checkStation({ maxSessions: '9', dailyTokens: '99999' }, BOARD).invalid].sort()).toEqual(['dailyTokens', 'maxSessions']);
  });
});

describe('Settings › Trạm › Máy này nhận việc', () => {
  it('AC-17-34: sửa bốn giá trị, lưu một lần, mở lại app vẫn còn', async () => {
    const { engine, sent, settings, user } = setup();
    const { unmount } = await renderShellApp('vi', { engine });
    await user.click(await screen.findByRole('radio', { name: 'Chỉ chạy khi tôi bấm "Bắt đầu"' }, SLOW));
    await user.click(screen.getByRole('checkbox', { name: 'Cả ngày' }));
    fireEvent.change(screen.getByLabelText('Từ'), { target: { value: '22:00' } });
    fireEvent.change(screen.getByLabelText('Đến'), { target: { value: '06:00' } });
    await user.clear(screen.getByLabelText('Số việc cùng lúc'));
    await user.type(screen.getByLabelText('Số việc cùng lúc'), '3');
    await user.clear(screen.getByLabelText('Trần token mỗi ngày'));
    await user.type(screen.getByLabelText('Trần token mỗi ngày'), '2500000{Enter}');
    const saved = { level: 0, hours: { from: '22:00', to: '06:00' }, maxSessions: 3, dailyTokens: 2_500_000 };
    expect(await screen.findByText('Đã lưu.')).toBeTruthy();
    expect(sent()).toEqual([saved]);
    expect(settings.current().board).toMatchObject(saved);

    unmount();
    await renderShellApp('vi', { engine });
    expect((await screen.findByLabelText<HTMLInputElement>('Trần token mỗi ngày', undefined, SLOW)).value).toBe('2.500.000');
    expect(screen.getByLabelText<HTMLInputElement>('Từ').value).toBe('22:00');
  });

  it('(ja) ô sai → báo khoảng cho phép, không lưu được; hoàn tác thì về giá trị cũ; đổi danh mục vẫn giữ phần đang sửa', async () => {
    const { engine, sent, user } = setup('ja');
    await renderShellApp('ja', { engine });
    const field = () => screen.findByLabelText<HTMLInputElement>('同時に実行するタスク数', undefined, SLOW);
    await user.clear(await field());
    await user.type(await field(), '9{Enter}');
    expect(screen.getByText('1～8 の整数を入力してください。')).toBeTruthy();
    expect(sent()).toEqual([]);
    const nav = (name: RegExp) => screen.getByRole('button', { name });
    await user.click(nav(/^一般/));
    await user.click(nav(/^ステーション/));
    expect((await field()).value).toBe('9');
    await user.click(screen.getAllByRole('button', { name: '元に戻す' })[1] as HTMLElement);
    await waitFor(async () => expect((await field()).value).toBe('1'));
  });

  it('chọn lại "Cả ngày" → giờ đã gõ không tính là thay đổi', async () => {
    const { engine, user } = setup();
    await renderShellApp('vi', { engine });
    const allDay = await screen.findByRole('checkbox', { name: 'Cả ngày' }, SLOW);
    await user.click(allDay);
    fireEvent.change(screen.getByLabelText('Từ'), { target: { value: '10:00' } });
    await user.click(allDay);
    expect(screen.getAllByText('Chưa có thay đổi')).toHaveLength(2);
  });

  it('AC-17-34: địa chỉ chỉ có một chỗ, ở phần trạm; trống thì không lưu được; sửa thì lưu riêng, không gửi giá trị của máy', async () => {
    const { engine, sent, settings, user } = setup();
    await renderShellApp('vi', { engine });
    const address = await screen.findByLabelText<HTMLInputElement>('Địa chỉ trạm', undefined, SLOW);
    expect(screen.queryAllByText(/tram\.test/)).toEqual([]);
    expect(screen.getByText(/vẫn giữ dấu đã xác nhận/).id).toBe(address.getAttribute('aria-describedby'));
    await user.clear(address);
    await user.keyboard('{Enter}');
    expect(address.getAttribute('aria-invalid')).toBe('true');
    expect(sent()).toEqual([]);
    await user.type(address, 'https://moi.test:9000/{Enter}');
    expect(await screen.findByText('Đã lưu.')).toBeTruthy();
    expect(sent()).toEqual([{ address: 'https://moi.test:9000' }]);
    expect(settings.current().board?.address).toBe('https://moi.test:9000');
    expect(address.value).toBe('https://moi.test:9000');
  });
});
