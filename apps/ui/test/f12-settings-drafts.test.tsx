// @vitest-environment jsdom
// T-12-52: các nhóm có nút "Lưu" của Settings giữ bản nháp khi đổi danh mục (F12 R25), trong khung thật với engine giả.
import { ApiFailure, apiError, type AppSettings, type RoleDefinition } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeRoles } from '../src/screens/projects/fake-roles.ts';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { createFakeJev } from '../src/screens/settings/fake-jev.ts';
import { openRole, renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const IMPL = 'Implementer (viết code)';
const TESTER: RoleDefinition = { id: 'tester', base: 'implementer', label: 'Tester', chain: [{ provider: 'claude', model: 'opus' }] };

async function open(category: AppSettings['ui']['settings']['category'], over: FakeHandlers = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category } });
  settings.setCustomRoles([TESTER]);
  const projects = createFakeProjects();
  // Chặn đúng lần lưu do test bấm; `ui.*` do khung tự lưu vẫn chạy.
  let held: ((error?: ApiFailure) => void) | null = null;
  let hold = false;
  const { engine } = await renderInShell({
    ...settings.handlers,
    ...projects.handlers,
    ...createFakeAgents({ providers: [fakeProvider('claude')] }).handlers,
    ...createFakeRoles({ settings: settings.current, setCustomRoles: settings.setCustomRoles, projects: projects.list }).handlers,
    ...createFakeJev(settings.current).handlers,
    'settings.update': async (patch) => {
      if (hold && !('ui' in patch)) {
        const error = await new Promise<ApiFailure | undefined>((r) => (held = r));
        if (error) throw error;
      }
      return settings.handlers['settings.update'](patch);
    },
    ...over,
  });
  const user = userEvent.setup();
  return {
    engine, settings, user,
    go: async (name: string) => user.click(await screen.findByRole('button', { name })),
    marked: (name: string) => screen.queryByRole('button', { name: `${name} chưa lưu` }) !== null,
    holdSaves: () => (hold = true),
    answer: (error?: ApiFailure) => act(async () => held?.(error)),
    press: (box: HTMLElement, name: string) => user.click(within(box).getByRole('button', { name })),
  };
}
const group = openRole;
const model = (box: HTMLElement, n = 1) => within(box).getByRole<HTMLInputElement>('combobox', { name: `Model dòng ${n}` });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe('Settings: giữ bản nháp khi đổi danh mục (T-12-52)', () => {
  it('AC-12-43, F12 R25: chuỗi của vai trò gốc và vai trò tuỳ chỉnh còn nguyên, mỗi vai trò một bản nháp; lưu xong hết dấu', async () => {
    const env = await open('agent');
    await env.press(await group(IMPL), 'Thêm dòng');
    type(model(await group(IMPL)), 'claude-goc');
    type(model(await group('Tester (tester)')), 'claude-rieng');
    await env.go('Bảo mật');
    expect(env.marked('Agent')).toBe(true);
    await env.go('Agent chưa lưu');
    expect(model(await group(IMPL)).value).toBe('claude-goc');
    expect(screen.queryAllByDisplayValue('claude-goc')).toHaveLength(1);
    expect(model(await group('Tester (tester)')).value).toBe('claude-rieng');
    await env.press(await group(IMPL), 'Lưu');
    await waitFor(() => expect(env.settings.current().agents.roles.implementer?.chain).toEqual([{ provider: 'claude', model: 'claude-goc' }]));
    expect(env.marked('Agent')).toBe(true);
    await env.press(await group('Tester (tester)'), 'Lưu');
    await waitFor(() => expect(env.marked('Agent')).toBe(false));
    expect(model(await group('Tester (tester)')).value).toBe('claude-rieng');
  });

  it('F12 R25: model có dấu cách thừa → lưu bản đã cắt và hết bản nháp; điền lại mặc định là bản nháp, Lưu xong thì hết', async () => {
    const env = await open('agent');
    await env.press(await group(IMPL), 'Thêm dòng');
    type(model(await group(IMPL)), ' claude-x ');
    await env.press(await group(IMPL), 'Lưu');
    await waitFor(() => expect(env.marked('Agent')).toBe(false));
    expect(model(await group(IMPL)).value).toBe('claude-x');
    type(model(await group(IMPL)), 'claude-y');
    await env.press(await group(IMPL), 'Điền lại mặc định');
    await env.go('Bảo mật');
    await env.go('Agent chưa lưu');
    await env.press(await group(IMPL), 'Lưu');
    await waitFor(() => expect(env.marked('Agent')).toBe(false));
    expect(within(await group(IMPL)).queryByRole('combobox', { name: 'Model dòng 1' })).toBeNull();
  });

  it('F12 R25: xoá vai trò tuỳ chỉnh → bản nháp của nó mất theo', async () => {
    const env = await open('agent');
    type(model(await group('Tester (tester)')), 'claude-rieng');
    expect(env.marked('Agent')).toBe(true);
    await env.press(await group('Tester (tester)'), 'Xoá vai trò');
    await env.press(await screen.findByRole('alertdialog'), 'Xoá vai trò');
    await waitFor(() => expect(env.marked('Agent')).toBe(false));
  });

  it('F12 R25: Jev giữ các ô đang sửa; gõ lại đúng giá trị đang lưu thì hết dấu', async () => {
    const env = await open('jev');
    const field = () => screen.findByLabelText<HTMLInputElement>('Thời gian chờ (giây)');
    const saved = (await field()).value;
    type(await field(), '20');
    await env.go('Bảo mật');
    await env.go('Jev chưa lưu');
    expect((await field()).value).toBe('20');
    type(await field(), saved);
    expect(env.marked('Jev')).toBe(false);
  });

  it('F14 R3, F12 R25: đang đổi profile mà gõ lại model của profile đang lưu → vẫn báo sai theo profile mới', async () => {
    const env = await open('jev');
    const field = () => screen.findByLabelText<HTMLInputElement>('Model ghim');
    const saved = (await field()).value;
    await env.user.click(screen.getByRole('radio', { name: 'AIML API' }));
    type(await field(), saved);
    expect((await field()).value).toBe(saved);
    expect((await field()).getAttribute('aria-invalid')).toBe('true');
  });

  it('AC-12-17, F12 R25: rời danh mục lúc đang lưu mà engine nhận ra khoá bị dán nhầm → bản nháp đó vẫn bị bỏ', async () => {
    const env = await open('jev');
    const field = () => screen.findByLabelText<HTMLInputElement>('Tên biến môi trường chứa khoá');
    const name = (await field()).value;
    type(await field(), 'KHOA_DAN_NHAM');
    env.holdSaves();
    await env.go('Lưu');
    await env.go('Bảo mật');
    await env.answer(new ApiFailure(apiError('invalid_input', 'x', { reason: 'decision_key_env_is_value' })));
    await waitFor(() => expect(env.marked('Jev')).toBe(false));
    await env.go('Jev');
    expect((await field()).value).toBe(name);
  });

  it('F12 R25: số ngày xoá transcript còn nguyên và vẫn chặn "Dọn ngay"', async () => {
    const env = await open('general');
    const section = () => screen.findByRole('group', { name: 'Dọn dữ liệu' });
    await env.user.click(within(await section()).getByRole('checkbox'));
    type(await within(await section()).findByRole('textbox', { name: 'Xoá khi session đã kết thúc quá (ngày)' }), '30');
    await env.go('Bảo mật');
    await env.go('Chung chưa lưu');
    expect(within(await section()).getByRole('textbox', { name: 'Xoá khi session đã kết thúc quá (ngày)' })).toHaveProperty('value', '30');
    expect(within(await section()).getByRole('button', { name: 'Dọn ngay…' }).getAttribute('aria-disabled')).toBe('true');
    await env.press(await section(), 'Lưu số ngày');
    await waitFor(() => expect(env.marked('Chung')).toBe(false));
  });
});
