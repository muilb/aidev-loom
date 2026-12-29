// @vitest-environment jsdom
// Settings › Trạm: nối trạm lần đầu (F12 R26, F17 R1, R2; T-17-22) trong app thật với engine giả.
import { ApiFailure, apiError } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { FAKE_FINGERPRINT } from '../src/screens/board/fake-store.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const SLOW = { timeout: 5000 };
const ADDRESS = 'https://tram.test:8443';
const CODE = '0123456789ABCDEFGHJKMNPQRS';
const grouped = (f: string) => f.replace(/.{4}(?=.)/g, '$& ');

beforeAll(installDomStubs);
afterEach(cleanup);

async function open(lng: 'vi' | 'ja' = 'vi', savedAddress?: string) {
  const engine = createDevEngine();
  const base = defaultFakeSettings(lng);
  const settings = createFakeSettings({
    ...base,
    ui: { ...base.ui, lastScreen: 'settings', settings: { category: 'station' } },
  });
  if (savedAddress !== undefined) settings.setCert(savedAddress, FAKE_FINGERPRINT);
  const station = createFakeBoard({ status: { connection: 'not_joined' }, emit: (e) => engine.emit('board', e), onJoined: settings.setJoined, onCert: settings.setCert });
  for (const [name, handler] of Object.entries({ ...settings.handlers, ...station.handlers })) engine.handle(name as never, handler as never);
  await renderShellApp(lng, { engine });
  const sent = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { engine, settings, sent, user: userEvent.setup() };
}

describe('Settings › Trạm: chưa nối', () => {
  it('AC-17-20, AC-17-34: chỉ có phần nối; xác nhận dấu rồi mới có ô mã mời; làm hết bằng bàn phím', async () => {
    const { user, engine, sent, settings } = await open();
    const address = await screen.findByLabelText('Địa chỉ trạm', undefined, SLOW);
    expect(screen.queryByRole('button', { name: 'Ngắt trạm' })).toBeNull();
    address.focus();
    await user.keyboard(`${ADDRESS}/{Enter}`);
    const check = await screen.findByRole('group', { name: 'So dấu nhận dạng của trạm' });
    expect(document.activeElement).toBe(check);
    expect(within(check).getByText(grouped(FAKE_FINGERPRINT))).toBeTruthy();
    expect(screen.queryByLabelText('Mã mời')).toBeNull();
    expect(sent('board.confirmCert')).toEqual([]);

    await user.tab();
    await user.keyboard('{Enter}');
    const code = await screen.findByLabelText('Mã mời');
    expect(document.activeElement).toBe(code);
    expect(sent('board.join')).toEqual([]);
    await user.keyboard('abc{Enter}');
    expect(screen.getByText(/Mã mời gồm 26 chữ và số/)).toBeTruthy();
    expect(screen.getByText('Nhập tên máy, tối đa 100 ký tự.')).toBeTruthy();
    expect(sent('board.join')).toEqual([]);

    await user.clear(code);
    await user.keyboard(CODE.toLowerCase());
    await user.tab();
    await user.keyboard('Máy A{Enter}');
    expect(await screen.findByRole('heading', { name: 'Trạm nhóm' }, SLOW)).toBeTruthy();
    expect(sent('board.confirmCert')).toEqual([{ address: ADDRESS, fingerprint: FAKE_FINGERPRINT }]);
    expect(sent('board.join')).toEqual([{ code: CODE, deviceName: 'Máy A' }]);
    // `confirmCert` tự lưu địa chỉ cùng chứng chỉ; màn không ghi cài đặt trước khi nối.
    expect(engine.calls.map((c) => c.name).filter((n) => /^board\.(probe|confirmCert|join)$|^settings\.update$/.test(n))).toEqual(['board.probe', 'board.confirmCert', 'board.join']);
    expect(settings.current().board?.address).toBe(ADDRESS);
    await waitFor(() => expect(document.activeElement?.contains(screen.getByRole('heading', { name: 'Trạm nhóm' }))).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('địa chỉ sai → báo ở ô, không gọi trạm; dấu không khớp → không gửi gì, về ô địa chỉ', async () => {
    const { user, sent } = await open();
    const address = await screen.findByLabelText('Địa chỉ trạm', undefined, SLOW);
    await user.type(address, 'http://tram.test{Enter}');
    expect(address.getAttribute('aria-invalid')).toBe('true');
    expect(sent('board.probe')).toEqual([]);
    await user.clear(address);
    await user.type(address, `${ADDRESS}{Enter}`);
    await user.click(await screen.findByRole('button', { name: 'Không khớp' }));
    expect(screen.getByText(/chưa gửi gì tới trạm/)).toBeTruthy();
    expect(document.activeElement).toBe(address);
    expect([...sent('board.confirmCert'), ...sent('board.join')]).toEqual([]);
  });

  it('sửa địa chỉ sau khi đã xác nhận → ô mã mời mất, phải so dấu lại', async () => {
    const { user, engine } = await open();
    engine.handle('board.probe', () => ({ fingerprint: FAKE_FINGERPRINT, known: 'same' }));
    const address = await screen.findByLabelText('Địa chỉ trạm', undefined, SLOW);
    await user.type(address, `${ADDRESS}{Enter}`);
    await screen.findByLabelText('Mã mời');
    await user.type(address, '1');
    expect(screen.queryByLabelText('Mã mời')).toBeNull();
  });

  it.each([
    ['cùng địa chỉ', ADDRESS, []],
    ['trạm đổi địa chỉ, chứng chỉ như cũ', 'https://cu.test:8443', [{ board: { address: ADDRESS } }]],
  ])('nối lại trạm đã xác nhận (%s) → không hỏi lại dấu, chỉ lưu địa chỉ khi địa chỉ đổi', async (_name, saved, updates) => {
    const { user, engine, sent, settings } = await open('vi', saved);
    engine.handle('board.probe', () => ({ fingerprint: FAKE_FINGERPRINT, known: 'same' }));
    engine.handle('board.join', () => {
      throw new ApiFailure(apiError('invalid_input', 'fake', { reason: 'invite_invalid' }));
    });
    const address = await screen.findByLabelText('Địa chỉ trạm', undefined, SLOW);
    await user.clear(address);
    await user.type(address, `${ADDRESS}{Enter}`);
    await user.type(await screen.findByLabelText('Mã mời'), CODE);
    await user.type(screen.getByLabelText('Tên máy này'), 'Máy A{Enter}');
    await screen.findByRole('alert');
    expect([sent('board.confirmCert'), sent('settings.update')]).toEqual([[], updates]);
    expect(settings.current().board?.address).toBe(ADDRESS);
  });

  it('AC-17-20 (ja): mã mời hết hạn → nói rõ, giữ chữ đã nhập', async () => {
    const { user, engine } = await open('ja');
    engine.handle('board.join', () => {
      throw new ApiFailure(apiError('invalid_input', 'fake', { reason: 'invite_invalid' }));
    });
    await user.type(await screen.findByLabelText('ステーションのアドレス', undefined, SLOW), `${ADDRESS}{Enter}`);
    await user.click(await screen.findByRole('button', { name: '一致したので確認する' }));
    await user.type(await screen.findByLabelText('招待コード'), CODE);
    await user.type(screen.getByLabelText('この PC の名前'), 'A{Enter}');
    expect((await screen.findByRole('alert')).textContent).toMatch(/^招待コードが間違っているか/);
    expect(screen.getByLabelText<HTMLInputElement>('招待コード').value).toBe(CODE);
  });
});
