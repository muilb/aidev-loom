// @vitest-environment jsdom
// T-12-39: Settings › Jev (F12 R18, F14 R1–R3, AC-12-14 phần UI) trên engine giả, gắn trong khung thật. Không gọi Jev thật.
import { ApiFailure, DEFAULT_DECISIONS_APP_SETTINGS, apiError, type DecisionsAppSettings, type DecisionsStatus } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeJev } from '../src/screens/settings/fake-jev.ts';
import { checkJev, keyEnvReason, looksLikeKey, usesOtherKeyEnv, withProfile } from '../src/screens/settings/jev-model.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const SAVED = DEFAULT_DECISIONS_APP_SETTINGS;
/** Khoá giả dựng lúc chạy (secret-scan không báo nhầm); chỉ có chữ / số / `_` nên lọt mẫu tên biến. */
const FAKE_KEY = ['ts', 'live', 'Q7w'.repeat(12)].join('_');
const KEY_LABEL = 'Tên biến môi trường chứa khoá';

interface Options {
  saved?: Partial<DecisionsAppSettings>;
  status?: Partial<DecisionsStatus>;
  over?: FakeHandlers;
}

async function open({ saved, status, over = {} }: Options = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'jev' } });
  if (saved) settings.handlers['settings.update']({ decisions: saved });
  const env = await renderInShell({ ...settings.handlers, ...createFakeJev(settings.current, status).handlers, ...over });
  const connection = await screen.findByRole('region', { name: 'Kết nối' });
  await waitFor(() => expect(connection.textContent).not.toContain('Đang kiểm tra khoá'));
  const calls = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return {
    ...env,
    connection,
    user: userEvent.setup(),
    calls,
    saves: () => calls('settings.update').filter((i) => 'decisions' in (i as object)),
    now: () => settings.current().decisions,
    field: (name: string) => screen.getByLabelText<HTMLInputElement>(name),
    type: (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } }),
    save: () => screen.getByRole<HTMLButtonElement>('button', { name: 'Lưu' }),
    probe: () => screen.getByRole<HTMLButtonElement>('button', { name: 'Gửi câu hỏi thử' }),
  };
}

const refuse = (reason: string): FakeHandlers => ({
  'settings.update': (patch) => {
    if (patch.decisions) throw new ApiFailure(apiError('invalid_input', 'x', { reason }));
    return seededSettings({ lastScreen: 'settings', settings: { category: 'jev' } }).current();
  },
});

describe('Settings › Jev: trạng thái khoá và lượng dùng (T-12-39)', () => {
  it('AC-12-14 (UI): chưa có khoá → nói rõ, hướng dẫn đúng tên biến đang dùng; không gọi decision.test; chưa cho gửi thử', async () => {
    const env = await open({ status: { keyEnv: 'MY_JEV' } });
    expect(within(env.connection).getByText('Chưa có khoá')).toBeTruthy();
    expect(within(env.connection).getByText(/tạo biến MY_JEV .*thoát hẳn aidev/)).toBeTruthy();
    expect(env.probe().disabled).toBe(true);
    expect(screen.getByText('Cần có khoá trước khi thử.')).toBeTruthy();
    expect(env.calls('decision.test')).toEqual([]);
  });

  it.each([
    ['invalid', 'Khoá sai', /từ chối khoá trong biến TYPESAFE_API_KEY/],
    ['unreachable', 'Không kết nối được', /Kiểm tra mạng, proxy/],
  ] as const)('AC-12-14 (UI): %s → "%s" kèm hướng dẫn', async (key, title, help) => {
    const env = await open({ status: { key } });
    expect(within(env.connection).getByText(title)).toBeTruthy();
    expect(within(env.connection).getByText(help)).toBeTruthy();
  });

  it('F12 R18: "Kiểm tra lại" đọc lại decisions.status, trong lúc đọc vẫn hiện kết quả trước kèm giờ kiểm; đọc lỗi → báo mã, bỏ kết quả cũ', async () => {
    let key: DecisionsStatus['key'] = 'missing';
    let release = () => {};
    let gate: Promise<void> | null = null;
    const base = createFakeJev(() => ({ decisions: SAVED }) as never).handlers['decisions.status'];
    const env = await open({
      over: {
        'decisions.status': async () => {
          await gate;
          if (key === 'unreachable') throw new ApiFailure(apiError('internal', 'x'));
          return { ...base(), key };
        },
      },
    });
    key = 'ok';
    gate = new Promise((r) => (release = r));
    await env.user.click(screen.getByRole('button', { name: 'Kiểm tra lại' }));
    expect(within(env.connection).getByText('Chưa có khoá')).toBeTruthy();
    expect(env.connection.textContent).toMatch(/Kiểm lúc \d\d\/\d\d\/\d{4} \d\d:\d\d\. Đang kiểm tra lại…/);
    release();
    expect(await within(env.connection).findByText('Khoá dùng được')).toBeTruthy();
    expect(env.connection.textContent).not.toContain('Đang kiểm tra lại');
    key = 'unreachable';
    await env.user.click(screen.getByRole('button', { name: 'Kiểm tra lại' }));
    expect((await within(env.connection).findByRole('alert')).textContent).toContain('internal');
    expect(within(env.connection).queryByText('Khoá dùng được')).toBeNull();
  });

  it('T-16-65: mở lại màn → hiện ngay kết quả lần trước, đọc lại đúng một lần ở phía sau rồi thay', async () => {
    let gate: Promise<void> | null = null;
    let release = () => {};
    let key: DecisionsStatus['key'] = 'ok';
    const base = createFakeJev(() => ({ decisions: SAVED }) as never).handlers['decisions.status'];
    const env = await open({ over: { 'decisions.status': async () => (await gate, { ...base(), key }) } });
    expect(env.calls('decisions.status')).toHaveLength(1);
    await env.user.click(screen.getByRole('button', { name: 'Giới hạn' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Kết nối' })).toBeNull());
    gate = new Promise((r) => (release = r));
    key = 'invalid';
    await env.user.click(screen.getByRole('button', { name: 'Jev' }));
    const again = await screen.findByRole('region', { name: 'Kết nối' });
    expect(within(again).getByText('Khoá dùng được')).toBeTruthy();
    expect(again.textContent).toContain('Đang kiểm tra lại…');
    expect(screen.getByRole('table', { name: 'Lượng dùng Jev' })).toBeTruthy();
    release();
    expect(await within(again).findByText('Khoá sai')).toBeTruthy();
    expect(env.calls('decisions.status')).toHaveLength(2);
  });

  it('T-16-65: vừa lưu cài đặt → không hiện kết quả của cài đặt cũ, kể cả khi rời màn rồi quay lại lúc đang kiểm', async () => {
    let gate: Promise<void> | null = null;
    let release = () => {};
    const base = createFakeJev(() => ({ decisions: SAVED }) as never).handlers['decisions.status'];
    const env = await open({ over: { 'decisions.status': async () => (await gate, { ...base(), key: 'ok' as const }) } });
    gate = new Promise((r) => (release = r));
    env.type('Thời gian chờ (giây)', '20');
    await env.user.click(env.save());
    expect(await within(env.connection).findByText('Đang kiểm tra khoá…')).toBeTruthy();
    expect(within(env.connection).queryByText('Khoá dùng được')).toBeNull();
    await env.user.click(screen.getByRole('button', { name: 'Giới hạn' }));
    await env.user.click(await screen.findByRole('button', { name: 'Jev' }));
    const again = await screen.findByRole('region', { name: 'Kết nối' });
    expect(within(again).queryByText('Khoá dùng được')).toBeNull();
    release();
    expect(await within(again).findByText('Khoá dùng được')).toBeTruthy(); // kết quả giống hệt lần trước vẫn hiện lại
  });

  it.each([false, true])('T-16-65: quay lại sau hơn 5 phút → kết quả lần trước vẫn hiện ngay; vừa lưu cài đặt (%s) thì không', async (saved) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let gate: Promise<void> | null = null;
      let release = () => {};
      const base = createFakeJev(() => ({ decisions: SAVED }) as never).handlers['decisions.status'];
      const env = await open({ over: { 'decisions.status': async () => (await gate, { ...base(), key: 'ok' as const }) } });
      gate = new Promise((r) => (release = r));
      if (saved) {
        env.type('Thời gian chờ (giây)', '20');
        await env.user.click(env.save());
        await within(env.connection).findByText('Đang kiểm tra khoá…');
      }
      await env.user.click(screen.getByRole('button', { name: 'Giới hạn' }));
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Kết nối' })).toBeNull());
      await act(() => vi.advanceTimersByTimeAsync(6 * 60_000));
      await env.user.click(screen.getByRole('button', { name: 'Jev' }));
      const again = await screen.findByRole('region', { name: 'Kết nối' });
      expect(within(again).queryByText('Khoá dùng được') === null).toBe(saved);
      release();
      expect(await within(again).findByText('Khoá dùng được')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('F12 R18: bảng lượng dùng theo ngày / tháng (lần gọi, token vào); NFR-10 đổi JA ngay', async () => {
    const env = await open();
    const table = screen.getByRole('table', { name: 'Lượng dùng Jev' });
    const rows = within(table).getAllByRole('row').slice(1).map((r) => [...r.querySelectorAll('th, td')].map((c) => c.textContent));
    expect(rows).toEqual([['Hôm nay', '3', '4.200'], ['Tháng này', '41', '61.500']]);
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByRole('table', { name: 'Jev の使用量' }).textContent).toContain('61,500');
  });
});

describe('Settings › Jev: gửi câu hỏi thử (T-12-39)', () => {
  it('F12 R18, F14 R21: chỉ gửi sau khi xác nhận; huỷ → không gửi; kết quả có model, thời gian, token', async () => {
    const env = await open({ status: { key: 'ok' } });
    await env.user.click(env.probe());
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Tốn ít nhất một lượt gọi');
    await env.user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(env.calls('decision.test')).toEqual([]);
    await env.user.click(env.probe());
    await env.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Gửi' }));
    expect(await screen.findByText('Jev trả lời được: jev-1.14.0, 1.234 ms, 57 token vào.')).toBeTruthy();
    expect(env.calls('decision.test')).toEqual([{ state: 'Hello.', question: { type: 'noul', instructions: 'Is the text a greeting?' }, model: 'pinned' }]);
  });

  it('F14 R8: lỗi → nghĩa của mã, HTTP status, request id; không hiện message của máy chủ', async () => {
    const error = { code: 'rate_limited' as const, status: 429, requestId: 'req-9', message: 'SERVER TEXT' };
    const env = await open({ status: { key: 'ok' }, over: { 'decision.test': () => ({ status: 'error', error }) } });
    await env.user.click(env.probe());
    await env.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Gửi' }));
    const shown = await screen.findByText(/giới hạn tốc độ/);
    expect(shown.textContent).toBe('Jev đang giới hạn tốc độ. Thử lại sau. HTTP 429. Request id: req-9.');
    expect(document.body.textContent).not.toContain('SERVER TEXT');
  });

  it('F12 R18: có thay đổi chưa lưu → không cho gửi; lưu xong → bỏ kết quả cũ, đọc lại trạng thái khoá', async () => {
    const env = await open({ status: { key: 'ok' } });
    await env.user.click(env.probe());
    await env.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Gửi' }));
    await screen.findByText(/Jev trả lời được/);
    env.type('Thời gian chờ (giây)', '20');
    expect(env.probe().disabled).toBe(true);
    expect(screen.getByText(/lần thử dùng cài đặt đang lưu/)).toBeTruthy();
    const before = env.calls('decisions.status').length;
    await env.user.click(env.save());
    await waitFor(() => expect(env.calls('decisions.status').length).toBe(before + 1));
    await waitFor(() => expect(env.probe().disabled).toBe(false));
    expect(screen.queryByText(/Jev trả lời được/)).toBeNull();
  });
});

describe('Settings › Jev: cài đặt (T-12-39)', () => {
  it('F12 R18: sửa nhiều ô → lưu đúng các khoá đã đổi; chưa đổi gì → nút Lưu tắt', async () => {
    const env = await open();
    expect(env.save().disabled).toBe(true);
    env.type(KEY_LABEL, ' MY_JEV_KEY ');
    env.type('Thời gian chờ (giây)', '30');
    env.type('Số lần gọi tối đa mỗi session', '1000');
    await env.user.click(env.save());
    expect(await screen.findByText('Đã lưu.')).toBeTruthy();
    expect(env.saves()).toEqual([{ decisions: { keyEnv: 'MY_JEV_KEY', timeoutMs: 30_000, callsPerSession: 1000 } }]);
    expect(env.field(KEY_LABEL).value).toBe('MY_JEV_KEY');
    expect(env.save().disabled).toBe(true);
  });

  it('F12 R18, F14 R1, R3: đổi profile → thay model ghim, báo nơi nhận dữ liệu và chưa kiểm với API thật; về lại → như cũ', async () => {
    const env = await open();
    await env.user.click(screen.getByRole('radio', { name: 'AIML API' }));
    expect(env.field('Model ghim').value).toBe('typesafe/jev-1.14');
    expect(screen.getByRole('note').textContent).toContain('sẽ đi tới AIML API');
    expect(screen.getByText('AIML API chưa được kiểm với API thật.')).toBeTruthy();
    expect(screen.getByText(/app đọc biến riêng của AIML API/)).toBeTruthy();
    await env.user.click(screen.getByRole('radio', { name: 'TypeSafe trực tiếp' }));
    expect(env.field('Model ghim').value).toBe('jev-1.14.0');
    expect(env.save().disabled).toBe(true);
    await env.user.click(screen.getByRole('radio', { name: 'AIML API' }));
    await env.user.click(env.save());
    await waitFor(() => expect(env.saves()).toEqual([{ decisions: { profile: 'aimlapi', model: 'typesafe/jev-1.14' } }]));
  });

  it('F12 R18, F14 R3: alias / tên rút gọn, số ngoài khoảng → lỗi tại ô, không lưu được', async () => {
    const env = await open();
    env.type('Model ghim', 'jev-latest');
    env.type('Thời gian chờ (giây)', '31');
    env.type('Số lần gọi tối đa mỗi session', '0');
    expect(screen.getByRole('alert').textContent).toContain('Alias như jev-latest không dùng được');
    expect(['Model ghim', 'Thời gian chờ (giây)', 'Số lần gọi tối đa mỗi session', KEY_LABEL].map((l) => env.field(l).getAttribute('aria-invalid'))).toEqual(['true', 'true', 'true', 'false']);
    expect(env.save().disabled).toBe(true);
  });

  it('AC-12-17 (UI): engine nhận ra khoá bị dán nhầm → lỗi tại ô, ô về tên đang lưu, giá trị không còn ở đâu trên màn; ô khác giữ nguyên', async () => {
    const env = await open({ over: refuse('decision_key_env_is_value') });
    await env.user.click(env.field(KEY_LABEL));
    await env.user.clear(env.field(KEY_LABEL));
    await env.user.paste(FAKE_KEY);
    env.type('Thời gian chờ (giây)', '20');
    await env.user.click(env.save());
    await env.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Đúng là tên biến, lưu' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Đây là giá trị khoá, không phải tên biến. App không lưu và đã bỏ nội dung khỏi ô.');
    expect(env.field(KEY_LABEL).value).toBe('TYPESAFE_API_KEY');
    expect(env.field(KEY_LABEL).getAttribute('aria-invalid')).toBe('true');
    expect(env.field('Thời gian chờ (giây)').value).toBe('20');
    const values = [...document.querySelectorAll('input')].map((i) => i.value).join('\n');
    expect(document.body.innerHTML + values).not.toContain(FAKE_KEY);
    env.type(KEY_LABEL, 'OTHER');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['cancel', 'escape', 'enter'] as const)('AC-12-17 (UI): tên trông giống khoá → hỏi lại, hộp thoại không nhắc nội dung; %s → không lưu, ô về tên đang lưu, ô khác giữ nguyên', async (how) => {
    const env = await open();
    env.type(KEY_LABEL, FAKE_KEY);
    env.type('Thời gian chờ (giây)', '20');
    await env.user.click(env.save());
    const dialog = screen.getByRole('alertdialog', { name: 'Đây có đúng là tên biến môi trường không?' });
    expect(dialog.textContent).not.toContain(FAKE_KEY);
    if (how === 'cancel') await env.user.click(within(dialog).getByRole('button', { name: 'Bỏ nội dung vừa nhập' }));
    else await env.user.keyboard(how === 'enter' ? '{Enter}' : '{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(env.saves()).toEqual([]);
    expect(env.field(KEY_LABEL).value).toBe('TYPESAFE_API_KEY');
    expect(env.field('Thời gian chờ (giây)').value).toBe('20');
    expect(document.body.innerHTML).not.toContain(FAKE_KEY);
  });

  it('F12 R18: tên trông giống khoá mà người dùng xác nhận → lưu cùng các ô khác; hộp thoại không hỏi khi chỉ đổi ô khác', async () => {
    const env = await open();
    env.type(KEY_LABEL, 'my_jev_key');
    env.type('Thời gian chờ (giây)', '20');
    await env.user.click(env.save());
    await env.user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Đúng là tên biến, lưu' }));
    await waitFor(() => expect(env.saves()).toEqual([{ decisions: { keyEnv: 'my_jev_key', timeoutMs: 20_000 } }]));
    await waitFor(() => expect(env.field(KEY_LABEL).value).toBe('my_jev_key'));
    env.type('Thời gian chờ (giây)', '25');
    await env.user.click(env.save());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(env.saves()).toHaveLength(2));
  });

  it('AC-12-17 (UI): tên biến dành riêng → lỗi riêng tại ô; lỗi khác → báo mã, giữ nội dung đã gõ', async () => {
    const reserved = await open({ over: refuse('decision_key_env_reserved') });
    reserved.type(KEY_LABEL, 'PATH');
    await reserved.user.click(reserved.save());
    expect((await screen.findByRole('alert')).textContent).toContain('dành riêng cho app');
    cleanup();
    const other = await open({ over: refuse('settings_invalid') });
    other.type(KEY_LABEL, 'MY_KEY');
    await other.user.click(other.save());
    expect(await screen.findByText(/invalid_input/)).toBeTruthy();
    expect(other.field(KEY_LABEL).value).toBe('MY_KEY');
  });

  it('F12 R25, R18: Hoàn tác → mọi ô về giá trị đang lưu, bỏ cả lỗi ở ô tên biến, không gửi gì (T-12-55)', async () => {
    const env = await open();
    env.type('Thời gian chờ (giây)', '0');
    await env.user.click(env.field(KEY_LABEL));
    await env.user.paste(FAKE_KEY.replaceAll('_', '-'));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(env.save().disabled).toBe(true);
    await env.user.click(screen.getByRole('button', { name: 'Hoàn tác' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(env.field('Thời gian chờ (giây)').value).toBe('15');
    expect(screen.getByText('Chưa có thay đổi')).toBeTruthy();
    expect(env.saves()).toEqual([]);
  });

  it('AC-12-17 (UI): dán thứ không giống tên biến (khoá có dấu gạch) → không vào ô, không nhắc lại, không gửi', async () => {
    const env = await open();
    const pasted = FAKE_KEY.replaceAll('_', '-');
    await env.user.click(env.field(KEY_LABEL));
    await env.user.paste(pasted);
    expect(screen.getByRole('alert').textContent).toContain('không phải tên biến nên không được đưa vào ô');
    expect(env.field(KEY_LABEL).value).toBe('TYPESAFE_API_KEY');
    expect(document.body.innerHTML).not.toContain(pasted);
    expect(env.saves()).toEqual([]);
  });
});

describe('Quy tắc nhập (jev-model)', () => {
  it('AC-12-17 (UI): hỏi lại khi có chữ thường hoặc dài hơn 32 ký tự; tên mặc định của hai profile không bị hỏi', () => {
    for (const name of ['TYPESAFE_API_KEY', 'AIMLAPI_API_KEY', 'MY_JEV_KEY_2', 'K'.repeat(32)]) expect(looksLikeKey(name), name).toBe(false);
    for (const name of ['Typesafe_API_KEY', 'K'.repeat(33), FAKE_KEY]) expect(looksLikeKey(name), name).toBe(true);
  });

  it('F12 R18: biên của timeout / lượt gọi; số lẻ, chữ → sai; giá trị trùng bản đang lưu → không có trong patch', () => {
    for (const timeout of ['4', '31', '5.5', 'x', '']) expect([...checkJev({ timeout }, SAVED).invalid], timeout).toEqual(['timeout']);
    for (const calls of ['0', '1001', '-1']) expect([...checkJev({ calls }, SAVED).invalid], calls).toEqual(['calls']);
    expect(checkJev({ timeout: '5', calls: '1' }, SAVED).patch).toEqual({ timeoutMs: 5000, callsPerSession: 1 });
    expect(checkJev({ keyEnv: SAVED.keyEnv, model: SAVED.model, timeout: '15', calls: '50' }, SAVED)).toEqual({ invalid: new Set(), patch: null });
  });

  it('F14 R3: model kiểm theo profile đang chọn, không theo profile đang lưu', () => {
    expect([...checkJev({ profile: 'aimlapi', model: 'jev-1.14.0' }, SAVED).invalid]).toEqual(['model']);
    expect(withProfile({ calls: '9', model: 'jev-2.0.0' }, 'typesafe', SAVED)).toEqual({ calls: '9' });
    expect(usesOtherKeyEnv('aimlapi', 'MY_KEY')).toBe(false);
    expect(usesOtherKeyEnv('typesafe', SAVED.keyEnv)).toBe(false);
    expect(keyEnvReason('settings_invalid')).toBeNull();
  });
});
