// @vitest-environment jsdom
// T-12-30: tab Bảo mật của project (F12 R11, R15, R16, R17; AC-12-13) trên engine giả, gắn trong khung thật.
import { ApiFailure, apiError, type ProjectSettingsPatch } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeProjectConfig, type FakeConfigSeed } from '../src/screens/projects/fake-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { isUnrestricted, sameFolder } from '../src/screens/projects/security-model.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

const ID = FAKE_PROJECT_IDS.webShop;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, 'aidev');
});

interface Options {
  saved?: ProjectSettingsPatch;
  config?: FakeConfigSeed;
  app?: 'worktree' | 'unrestricted';
  over?: FakeHandlers;
  picked?: string | null;
}

async function open({ saved, config, app, over = {}, picked }: Options = {}) {
  const store = createFakeProjects();
  if (saved) store.handlers['project.update']({ projectId: ID, settings: saved });
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: ID, tab: 'security' } });
  if (app) settings.handlers['settings.update']({ security: { readScope: app } });
  const pickFolder = vi.fn(() => Promise.resolve(picked ?? null));
  if (picked !== undefined) Object.assign(window, { aidev: { dialog: { pickFolder } } });
  const env = await renderInShell({ ...store.handlers, ...settings.handlers, ...createFakeProjectConfig(config).handlers, ...over });
  await screen.findByRole('tab', { name: 'Bảo mật', selected: true });
  return {
    ...env,
    pickFolder,
    user: userEvent.setup(),
    settings: () => {
      const p = store.list().find((x) => x.id === ID);
      if (!p) throw new Error('không có project giả');
      return p.settings;
    },
    updates: () => env.engine.calls.filter((c) => c.name === 'project.update').map((c) => (c.input as { settings: unknown }).settings),
  };
}

const scope = () => screen.findByRole('group', { name: 'Phạm vi đọc của agent' });
const radio = (name: string | RegExp) => screen.getByRole<HTMLInputElement>('radio', { name });
const flag = () => screen.findByRole<HTMLInputElement>('checkbox', { name: /provider không ép được phạm vi đọc/ });
const guard = (over = {}) => ({ name: 'no-secrets', run: ['node', 'my guard.mjs'], mode: 'persistent' as const, timeout: 5, source: 'team' as const, ...over });

describe('Tab Bảo mật: phạm vi đọc (T-12-30, F12 R15)', () => {
  it('F12 R15: "Không giới hạn" → hộp xác nhận nêu hậu quả; Enter / Esc / "Giữ giới hạn" không đổi gì; đồng ý → lưu đúng một khoá', async () => {
    const env = await open();
    await scope();
    for (const leave of ['{Enter}', '{Escape}', 'click']) {
      await env.user.click(radio('Không giới hạn'));
      const dlg = await screen.findByRole('alertdialog', { name: 'Bỏ giới hạn phạm vi đọc?' });
      expect(within(dlg).getAllByRole('listitem')).toHaveLength(4);
      expect(dlg.textContent).toContain('project web-shop');
      expect(document.activeElement?.textContent).toBe('Giữ giới hạn');
      if (leave === 'click') await env.user.click(within(dlg).getByRole('button', { name: 'Giữ giới hạn' }));
      else await env.user.keyboard(leave);
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(env.updates()).toEqual([]);
      expect(radio(/^Theo cài đặt app/).checked).toBe(true);
    }
    await env.user.click(radio('Không giới hạn'));
    await env.user.click(await screen.findByRole('button', { name: 'Bỏ giới hạn' }));
    await waitFor(() => expect(radio('Không giới hạn').checked).toBe(true));
    expect(env.updates()).toEqual([{ readScope: 'unrestricted' }]);
    expect(within(await scope()).getByRole('note').textContent).toContain('đang không giới hạn');
    // Siết lại: lưu ngay, không hỏi.
    await env.user.click(radio('Chỉ trong worktree'));
    await waitFor(() => expect(env.settings().readScope).toBe('worktree'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('F12 R15: về "Theo cài đặt app" khi app không giới hạn cũng là nới → phải xác nhận; app chỉ worktree → lưu ngay', async () => {
    const env = await open({ saved: { readScope: 'worktree' }, app: 'unrestricted' });
    await scope();
    await env.user.click(await screen.findByRole('radio', { name: 'Theo cài đặt app (đang là: Không giới hạn)' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(env.updates()).toEqual([]);
    await env.user.click(within(dlg).getByRole('button', { name: 'Bỏ giới hạn' }));
    await waitFor(() => expect(env.settings().readScope).toBeNull());
    expect(env.updates()).toEqual([{ readScope: null }]);
    cleanup();
    const strict = await open({ saved: { readScope: 'worktree' } });
    await scope();
    await strict.user.click(radio('Theo cài đặt app (đang là: Chỉ trong worktree)'));
    await waitFor(() => expect(strict.settings().readScope).toBeNull());
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('F12 R2c, R15: nhóm đặt min_read_scope → khoá, nhãn "nhóm quy định" + nguồn, hiện giá trị đang có hiệu lực (worktree)', async () => {
    const env = await open({ saved: { readScope: 'unrestricted' }, config: { team: { restrict: { minReadScope: 'worktree' }, source: { minReadScope: 'team' } } } });
    const group = await scope();
    const note = within(group).getByRole('note').textContent;
    expect(note).toContain('Nhóm quy định');
    expect(note).toContain('bản nhóm trên origin');
    expect(note).toContain('không có hiệu lực');
    expect(radio('Chỉ trong worktree').checked).toBe(true);
    for (const r of within(group).getAllByRole<HTMLInputElement>('radio')) expect(r.matches(':disabled')).toBe(true);
    await env.user.click(radio('Không giới hạn'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(env.updates()).toEqual([]);
    // Khoá riêng từng mục: cờ provider không bị khoá theo.
    expect((await flag()).matches(':disabled')).toBe(false);
  });

  it('AC-12-26 (UI): engine từ chối vì ràng buộc nhóm vừa đổi → báo đúng lý do, ô chọn giữ giá trị cũ, đọc lại cấu hình', async () => {
    const env = await open({
      over: {
        'project.update': () => {
          throw new ApiFailure(apiError('invalid_input', 'x', { reason: 'team_restricted', fieldErrors: { 'settings.readScope': 'team_restricted' } }));
        },
      },
    });
    await scope();
    const reads = () => env.engine.calls.filter((c) => c.name === 'project.config').length;
    const before = reads();
    await env.user.click(radio('Không giới hạn'));
    await env.user.click(await screen.findByRole('button', { name: 'Bỏ giới hạn' }));
    expect((await screen.findByRole('alert')).textContent).toContain('ràng buộc của nhóm');
    expect(radio(/^Theo cài đặt app/).checked).toBe(true);
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it('F12 R2c: project.config lỗi → không cho sửa hai khoá nhóm có thể khoá, vẫn sửa được thư mục đọc thêm', async () => {
    await open({
      over: {
        'project.config': () => {
          throw new ApiFailure(apiError('internal', 'x'));
        },
      },
    });
    expect((await screen.findByText(/không biết nhóm quy định gì/)).textContent).toContain('internal');
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByRole('region', { name: 'Thư mục được đọc thêm' })).toBeTruthy();
  });
});

describe('Tab Bảo mật: readAllow (T-12-30, F12 R15)', () => {
  it('F12 R15: chọn bằng hộp thoại thư mục → thêm; trùng (khác hoa thường / dấu) → báo, không gọi engine; bỏ → lưu danh sách còn lại', async () => {
    const env = await open({ saved: { readAllow: ['D:\\docs'] }, picked: 'E:\\Shared Docs' });
    const region = await screen.findByRole('region', { name: 'Thư mục được đọc thêm' });
    await env.user.click(within(region).getByRole('button', { name: 'Thêm thư mục…' }));
    await waitFor(() => expect(env.settings().readAllow).toEqual(['D:\\docs', 'E:\\Shared Docs']));
    await within(region).findByText('E:\\Shared Docs');
    env.pickFolder.mockResolvedValue('d:/DOCS/');
    await waitFor(() => expect(within(region).getByRole<HTMLButtonElement>('button', { name: 'Thêm thư mục…' }).disabled).toBe(false));
    await env.user.click(within(region).getByRole('button', { name: 'Thêm thư mục…' }));
    expect((await within(region).findByRole('alert')).textContent).toContain('đã có');
    expect(env.updates()).toHaveLength(1);
    await env.user.click(within(region).getByRole('button', { name: 'Bỏ D:\\docs' }));
    await waitFor(() => expect(env.settings().readAllow).toEqual(['E:\\Shared Docs']));
  });

  it('F12 R15: huỷ hộp thoại → không đổi; không có bridge → ô nhập, đường dẫn tương đối bị từ chối tại chỗ', async () => {
    const env = await open({ picked: null });
    const region = await screen.findByRole('region', { name: 'Thư mục được đọc thêm' });
    await env.user.click(within(region).getByRole('button', { name: 'Thêm thư mục…' }));
    expect(env.pickFolder).toHaveBeenCalledTimes(1);
    expect(env.updates()).toEqual([]);
    cleanup();
    Reflect.deleteProperty(window, 'aidev');
    const web = await open();
    await web.user.type(await screen.findByRole('textbox', { name: 'Đường dẫn thư mục' }), 'docs{Enter}');
    expect((await screen.findByRole('alert')).textContent).toContain('đường dẫn tuyệt đối');
    expect(web.updates()).toEqual([]);
  });

  it('F12 R15: đủ 50 thư mục → không thêm được nữa, nói rõ giới hạn', async () => {
    await open({ saved: { readAllow: Array.from({ length: 50 }, (_, i) => `D:\\d${i}`) }, picked: 'E:\\x' });
    expect(await screen.findByText(/Đã đủ 50 thư mục/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Thêm thư mục…' })).toBeNull();
  });
});

describe('Tab Bảo mật: allowUnscopedProviders (T-12-30, F12 R16)', () => {
  it('F12 R16: bật → hộp xác nhận nói rõ guard không có tác dụng; Enter / Esc không đổi; đồng ý → lưu; tắt → lưu ngay', async () => {
    const env = await open();
    for (const leave of ['{Enter}', '{Escape}']) {
      await env.user.click(await flag());
      const dlg = await screen.findByRole('alertdialog', { name: 'Cho phép provider không ép được phạm vi đọc?' });
      expect(within(dlg).getAllByRole('listitem')).toHaveLength(3);
      expect(dlg.textContent).toContain('Guard của app và của project không có tác dụng');
      expect(document.activeElement?.textContent).toBe('Giữ tắt');
      await env.user.keyboard(leave);
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(env.updates()).toEqual([]);
      expect((await flag()).checked).toBe(false);
    }
    await env.user.click(await flag());
    await env.user.click(await screen.findByRole('button', { name: 'Cho phép' }));
    await waitFor(async () => expect((await flag()).checked).toBe(true));
    await env.user.click(await flag());
    await waitFor(() => expect(env.settings().allowUnscopedProviders).toBe(false));
    expect(env.updates()).toEqual([{ allowUnscopedProviders: true }, { allowUnscopedProviders: false }]);
  });

  it('F12 R16, INV-04: nói rõ bật chỉ áp cho session mới, tắt thì session đang mở cũng bị chặn (T-06-32)', async () => {
    await open();
    expect(within(await screen.findByRole('group', { name: 'Provider không ép được phạm vi đọc' })).getByRole('note').textContent).toBe('Bật: chỉ áp cho session mới. Tắt: session đang mở cũng bị chặn từ lượt kế tiếp.');
  });

  it('F12 R2c, R16: nhóm khoá allow_unscoped_providers → ô tắt, không sửa được, kèm nguồn; phạm vi đọc không bị khoá theo', async () => {
    const env = await open({ saved: { allowUnscopedProviders: true }, config: { team: { restrict: { allowUnscopedProviders: false }, source: { allowUnscopedProviders: 'local' } } } });
    const box = await flag();
    expect([box.checked, box.matches(':disabled')]).toEqual([false, true]);
    const text = screen.getByRole('group', { name: 'Provider không ép được phạm vi đọc' }).textContent;
    for (const part of ['Nhóm quy định', 'trên máy này', 'không có hiệu lực']) expect(text).toContain(part);
    await env.user.click(box);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(radio('Không giới hạn').matches(':disabled')).toBe(false);
  });
});

describe('Tab Bảo mật: guard và policy chỉ xem (T-12-30, F12 R11, R17)', () => {
  it('AC-12-13 (UI): guards.yaml chưa commit → cảnh báo "chưa commit", guard trong đó không có trong danh sách có hiệu lực', async () => {
    await open({ config: { files: [{ path: '.aidev/guards.yaml', uncommitted: true }] } });
    const region = await screen.findByRole('region', { name: 'Guard của project' });
    expect(within(region).getByRole('note').textContent).toMatch(/Chưa commit.*guards\.yaml.*chưa có hiệu lực/);
    expect(within(region).getByText('Không có guard nào đang có hiệu lực.')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Policy của project' })).queryByRole('note')).toBeNull();
  });

  it('AC-12-13 (UI): đã commit → không cảnh báo; hiện tool, lệnh theo từng tham số, thời gian, nguồn; không có điều khiển sửa', async () => {
    await open({
      config: {
        files: [{ path: '.aidev/guards.yaml', uncommitted: false }, { path: '.aidev/policy.yaml', uncommitted: true }],
        guards: { items: [guard(), guard({ name: 'only-write', match: { tools: ['Write', 'Edit'] }, source: 'local' })], errors: [{ file: '.aidev/guards.yaml', path: '/guards/2', message: 'sai schema' }] },
      },
    });
    const region = await screen.findByRole('region', { name: 'Guard của project' });
    expect(within(region).queryByRole('note')).toBeNull();
    const rows = within(region).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows).toEqual(['no-secretsMọi tool["node","my guard.mjs"]5 giâyBản nhóm', 'only-writeWrite, Edit["node","my guard.mjs"]5 giâyBản trên máy']);
    expect(within(region).getByRole('alert').textContent).toContain('/guards/2');
    const policy = screen.getByRole('region', { name: 'Policy của project' });
    expect(policy.textContent).toContain('Project có .aidev/policy.yaml');
    expect(within(policy).getByRole('note').textContent).toContain('Chưa commit');
    for (const el of [region, policy]) expect(el.querySelectorAll('button, input, textarea, select')).toHaveLength(0);
  });

  it('T-12-81: guards.yaml hay policy.yaml hỏng → báo ở đúng mục của file đó', async () => {
    await open({ config: { problems: [{ source: 'team', file: '.aidev/policy.yaml', reason: 'invalid', message: 'x' }, { source: 'local', file: '.aidev/project.yaml', reason: 'invalid', message: 'x' }] } });
    const policy = await screen.findByRole('region', { name: 'Policy của project' });
    expect(within(policy).getByRole('alert').textContent).toContain('.aidev/policy.yaml (bản nhóm) sai định dạng');
    expect(within(screen.getByRole('region', { name: 'Guard của project' })).queryByRole('alert')).toBeNull();
  });

  it('F12 R11: không có policy.yaml → nói rõ; NFR-10 đổi JA ngay', async () => {
    const env = await open();
    expect((await screen.findByRole('region', { name: 'Policy của project' })).textContent).toContain('không có .aidev/policy.yaml');
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByRole('region', { name: 'プロジェクトのガード' })).toBeTruthy();
  });
});

describe('Quy tắc thuần của tab Bảo mật (T-12-30)', () => {
  it('F12 R15: chưa biết giá trị của app → coi là không giới hạn (phải hỏi trước khi nới)', () => {
    expect([isUnrestricted(null, undefined), isUnrestricted(null, 'worktree'), isUnrestricted(null, 'unrestricted'), isUnrestricted('worktree', 'unrestricted')]).toEqual([true, false, true, false]);
  });

  it('F12 R15: so thư mục như Windows', () => {
    expect(sameFolder('D:\\Docs\\', 'd:/docs')).toBe(true);
    expect(sameFolder('D:\\Docs', 'D:\\Docs2')).toBe(false);
  });
});
