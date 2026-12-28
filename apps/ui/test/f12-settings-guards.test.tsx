// @vitest-environment jsdom
// T-12-38: Settings › Bảo mật › Guard (F12 R17, AC-12-12) trên engine giả, gắn trong khung thật.
import { ApiFailure, type AppGuard, GUARDS_MAX, apiError } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { fakeProjectConfig } from '../src/screens/projects/fake-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { createFakeGuards } from '../src/screens/settings/fake-guards.ts';
import { applyGuardOp, argvOf, draftOf, parseDraft, parseInput } from '../src/screens/settings/guard-model.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const guard = (name: string, over: Partial<AppGuard> = {}): AppGuard => ({ name, run: ['node', `C:/g/${name}.js`], mode: 'persistent', timeout: 5, enabled: true, ...over });

async function open(guards: AppGuard[] = [], over: FakeHandlers = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'security' } });
  settings.handlers['settings.update']({ security: { guards } });
  const handlers = {
    ...settings.handlers, ...createFakeAgents().handlers, ...createFakeProjects().handlers, ...createFakeGuards(() => settings.current().security.guards).handlers, ...over,
  };
  const env = await renderInShell(handlers);
  const section = await screen.findByRole('region', { name: 'Guard' });
  const q = within(section);
  const calls = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return {
    ...env, settings, section, q, calls, user: userEvent.setup(),
    saves: () => calls('settings.update').filter((i) => 'security' in (i as object)),
    now: () => settings.current().security.guards,
    names: () => settings.current().security.guards.map((g) => g.name),
    button: (name: string) => q.getByRole<HTMLButtonElement>('button', { name }),
    setElsewhere: (next: AppGuard[]) => settings.handlers['settings.update']({ security: { guards: next } }),
  };
}

describe('Settings › Bảo mật › Guard: danh sách cấp app (T-12-38)', () => {
  it('F12 R17: thêm guard: argv mỗi dòng một tham số (dấu cách giữ nguyên), hiện đúng mảng sẽ chạy; lưu đúng một khoá', async () => {
    const t = await open();
    expect(t.q.getByText('Chưa có guard cấp app nào.')).toBeTruthy();
    await t.user.click(t.button('Thêm guard'));
    const form = within(t.q.getByRole('form', { name: 'Thêm guard' }));
    fireEvent.change(form.getByLabelText('Tên'), { target: { value: 'no-customer-data' } });
    fireEvent.change(form.getByLabelText('Tool áp dụng'), { target: { value: 'Read,  Bash' } });
    fireEvent.change(form.getByLabelText('Lệnh (mỗi dòng một tham số)'), { target: { value: 'node\n\nC:/my guards/g.js\n' } });
    expect(form.getByText('["node","C:/my guards/g.js"]')).toBeTruthy();
    fireEvent.change(form.getByLabelText('Thời gian tối đa (giây)'), { target: { value: '3' } });
    await t.user.click(form.getByRole('button', { name: 'Lưu guard' }));
    const want = { name: 'no-customer-data', match: { tools: ['Read', 'Bash'] }, run: ['node', 'C:/my guards/g.js'], mode: 'persistent', timeout: 3, enabled: true };
    expect(await t.q.findByRole('listitem', { name: 'no-customer-data' })).toBeTruthy();
    expect(t.saves()).toEqual([{ security: { guards: [want] } }]);
    expect(t.q.queryByRole('form')).toBeNull();
    expect(t.q.getByText('Đã lưu — áp dụng cho session tạo sau.')).toBeTruthy();
  });

  it('F12 R17: ô sai → lỗi tại ô (tên, trùng tên, tool, lệnh trống, timeout), không gọi engine', async () => {
    const t = await open([guard('a')]);
    await t.user.click(t.button('Thêm guard'));
    const form = within(t.q.getByRole('form'));
    const save = () => t.user.click(form.getByRole('button', { name: 'Lưu guard' }));
    fireEvent.change(form.getByLabelText('Tên'), { target: { value: 'Có Dấu' } });
    fireEvent.change(form.getByLabelText('Tool áp dụng'), { target: { value: 'Re-ad' } });
    fireEvent.change(form.getByLabelText('Thời gian tối đa (giây)'), { target: { value: '11' } });
    await save();
    expect(form.getAllByRole('alert').map((e) => e.id.replace(/^.*?-(?=\w+-error$)/, ''))).toEqual(['name-error', 'tools-error', 'run-error', 'timeout-error']);
    expect(form.getByLabelText('Tên').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(form.getByLabelText('Tên'), { target: { value: 'a' } });
    await save();
    expect(form.getByText('Đã có guard cấp app tên này.')).toBeTruthy();
    expect(t.saves()).toEqual([]);
  });

  it('F12 R17: sửa giữ vị trí và cờ bật / tắt; đổi thứ tự; bật lại lưu ngay; guard đầu / cuối không đi quá', async () => {
    const t = await open([guard('a'), guard('b', { enabled: false }), guard('c')]);
    expect([t.button('Đưa guard a lên trước').disabled, t.button('Đưa guard c ra sau').disabled]).toEqual([true, true]);
    await t.user.click(t.button('Sửa guard b'));
    fireEvent.change(t.q.getByLabelText('Tên'), { target: { value: 'b2' } });
    await t.user.click(t.button('Lưu guard'));
    await waitFor(() => expect(t.now()[1]).toEqual(guard('b2', { run: ['node', 'C:/g/b.js'], enabled: false })));
    await t.user.click(await t.q.findByRole('button', { name: 'Đưa guard b2 lên trước' }));
    await waitFor(() => expect(t.names()).toEqual(['b2', 'a', 'c']));
    await waitFor(() => expect(t.button('Đưa guard a ra sau').disabled).toBe(false));
    await t.user.click(t.button('Đưa guard a ra sau'));
    await waitFor(() => expect(t.names()).toEqual(['b2', 'c', 'a']));
    await waitFor(() => expect(within(t.q.getByRole('listitem', { name: 'b2' })).getByRole<HTMLInputElement>('checkbox').disabled).toBe(false));
    await t.user.click(within(t.q.getByRole('listitem', { name: 'b2' })).getByRole('checkbox'));
    await waitFor(() => expect(t.now()[0]?.enabled).toBe(true));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('F12 R17: tắt / xoá là hạ mức bảo vệ → hỏi, nêu hậu quả; Enter / Esc giữ guard; đồng ý mới lưu', async () => {
    const t = await open([guard('a'), guard('b')]);
    const toggle = () => within(t.q.getByRole('listitem', { name: 'a' })).getByRole<HTMLInputElement>('checkbox');
    for (const [press, title] of [[() => t.user.click(toggle()), 'Tắt guard a?'], [() => t.user.click(t.button('Xoá guard a')), 'Xoá guard a?']] as const) {
      for (const key of ['{Enter}', '{Escape}']) {
        await press();
        const dlg = await screen.findByRole('alertdialog', { name: title });
        expect(dlg.textContent).toContain('chỉ guard này chặn sẽ được cho qua');
        expect(document.activeElement?.textContent).toBe('Giữ guard');
        await t.user.keyboard(key);
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      }
    }
    expect(t.saves()).toEqual([]);
    expect(toggle().checked).toBe(true);
    await t.user.click(toggle());
    await t.user.click(await screen.findByRole('button', { name: 'Tắt guard' }));
    await waitFor(() => expect(t.now()[0]?.enabled).toBe(false));
    expect(await t.q.findByText('đang tắt')).toBeTruthy();
    await waitFor(() => expect(t.button('Xoá guard a').disabled).toBe(false));
    await t.user.click(t.button('Xoá guard a'));
    await t.user.click(await screen.findByRole('button', { name: 'Xoá guard' }));
    await waitFor(() => expect(t.names()).toEqual(['b']));
  });

  it('F12 R17: cửa sổ khác vừa thêm guard → thay đổi áp lên bản mới, không ghi đè; đúng guard đó đã đổi → không lưu, tải lại', async () => {
    const t = await open([guard('a'), guard('b', { enabled: false })]);
    t.setElsewhere([guard('a'), guard('b', { enabled: false }), guard('moi')]);
    await t.user.click(within(t.q.getByRole('listitem', { name: 'b' })).getByRole('checkbox'));
    await waitFor(() => expect(t.now()).toEqual([guard('a'), guard('b'), guard('moi')]));
    await t.q.findByRole('listitem', { name: 'moi' });
    t.setElsewhere([guard('a', { timeout: 9 }), guard('b')]);
    const n = t.saves().length;
    await t.user.click(t.button('Xoá guard a'));
    await t.user.click(await screen.findByRole('button', { name: 'Xoá guard' }));
    expect(await t.q.findByText(/Chưa lưu: danh sách guard vừa đổi ở nơi khác/)).toBeTruthy();
    expect(await within(t.q.getByRole('listitem', { name: 'a' })).findByText(/Tối đa 9 giây/)).toBeTruthy();
    expect(t.saves()).toHaveLength(n);
  });

  it('F12 R17: lưu lỗi → báo, form còn nguyên; guard spawn có cảnh báo', async () => {
    const t = await open([guard('cham', { mode: 'spawn' })], {
      'settings.update': (p) => {
        if (p.security) throw new ApiFailure(apiError('internal', 'x'));
        return seededSettings({}).current();
      },
    });
    expect(within(t.q.getByRole('listitem', { name: 'cham' })).getByText(/khởi động một chương trình mới ở mỗi lần gọi tool/)).toBeTruthy();
    await t.user.click(t.button('Sửa guard cham'));
    fireEvent.change(t.q.getByLabelText('Tên'), { target: { value: 'khac' } });
    await t.user.click(t.button('Lưu guard'));
    expect((await t.q.findByRole('alert')).textContent).toContain('internal');
    expect(t.q.getByLabelText<HTMLInputElement>('Tên').value).toBe('khac');
  });
});

describe('Settings › Bảo mật › Guard: giữ bản nháp (T-12-52, F12 R25)', () => {
  const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
  const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
  const nav = (t: Awaited<ReturnType<typeof open>>) => ({
    go: async (name: string) => t.user.click(await screen.findByRole('button', { name })),
    marked: () => screen.queryByRole('button', { name: 'Bảo mật chưa lưu' }) !== null,
    press: (name: string) => t.user.click(screen.getByRole('button', { name })),
  });

  it('AC-12-43, F12 R25: đang thêm guard mà qua danh mục khác → quay lại form còn mở, đủ các ô; Huỷ thì hết bản nháp', async () => {
    const t = await open();
    const n = nav(t);
    await n.press('Thêm guard');
    expect(n.marked()).toBe(false);
    type('Tên', 'g1');
    type('Lệnh (mỗi dòng một tham số)', 'node\nC:/my guards/g.js');
    await n.go('Agent');
    expect(n.marked()).toBe(true);
    await n.go('Bảo mật chưa lưu');
    await screen.findByRole('form', { name: 'Thêm guard' });
    expect(field('Tên').value).toBe('g1');
    expect(field('Lệnh (mỗi dòng một tham số)').value).toBe('node\nC:/my guards/g.js');
    // Gõ về như lúc mở: hết dấu, form vẫn mở.
    type('Tên', '');
    type('Lệnh (mỗi dòng một tham số)', '');
    expect(n.marked()).toBe(false);
    expect(screen.getByRole('form', { name: 'Thêm guard' })).toBeTruthy();
    type('Tên', 'g2');
    await n.press('Huỷ');
    expect(n.marked()).toBe(false);
    expect(screen.queryByRole('form', { name: 'Thêm guard' })).toBeNull();
    expect(t.saves()).toEqual([]);
  });

  it('F12 R17, R25: bản nháp sửa guard nhớ guard lúc mở form → guard đó đã đổi ở cửa sổ khác thì không ghi đè, chữ đang gõ còn nguyên', async () => {
    const t = await open([guard('a'), guard('b')]);
    const n = nav(t);
    await n.press('Sửa guard a');
    type('Thời gian tối đa (giây)', '7');
    await n.go('Agent');
    const elsewhere = [guard('a', { timeout: 9 }), guard('b')];
    await act(async () => {
      t.setElsewhere(elsewhere);
      await t.queryClient.invalidateQueries({ queryKey: ['settings.get'] });
    });
    await n.go('Bảo mật chưa lưu');
    await screen.findByRole('form', { name: 'Sửa guard a' });
    await n.press('Lưu guard');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(t.now()).toEqual(elsewhere);
    expect(field('Thời gian tối đa (giây)').value).toBe('7');
    expect(n.marked()).toBe(true);
  });

  it('F12 R25: rời danh mục lúc đang lưu → lưu xong hết bản nháp, quay lại form đã đóng; lưu lỗi → bản nháp còn', async () => {
    let answer: ((error?: ApiFailure) => void) | undefined;
    const engine: { save?: FakeHandlers['settings.update'] } = {};
    const t = await open([guard('a')], {
      'settings.update': async (patch) => {
        if ('security' in patch) {
          const error = await new Promise<ApiFailure | undefined>((r) => (answer = r));
          if (error) throw error;
        }
        if (!engine.save) throw new Error('chưa sẵn sàng');
        return engine.save(patch);
      },
    });
    engine.save = t.settings.handlers['settings.update'];
    const n = nav(t);
    for (const error of [new ApiFailure(apiError('internal', 'x')), undefined]) {
      if (error) {
        await n.press('Sửa guard a');
        type('Thời gian tối đa (giây)', '7');
      }
      await n.press('Lưu guard');
      await waitFor(() => expect(answer).toBeTruthy());
      await n.go('Agent');
      await act(async () => answer?.(error));
      answer = undefined;
      await waitFor(() => expect(n.marked()).toBe(error !== undefined));
      await n.go(error ? 'Bảo mật chưa lưu' : 'Bảo mật');
      await screen.findByRole('region', { name: 'Guard' });
      expect(screen.queryByRole('form', { name: 'Sửa guard a' }) !== null).toBe(error !== undefined);
    }
    expect(t.now()).toEqual([guard('a', { timeout: 7 })]);
  });
});

describe('Settings › Bảo mật › Guard: project và "Thử guard" (T-12-38)', () => {
  const layers = (root: HTMLElement) => within(root).getAllByRole('listitem').map((l) => l.textContent);

  it('AC-12-12 (UI): Read ~/.ssh/id_rsa → tầng nhạy cảm chặn kèm lý do, guard sau không chạy; đổi input → bỏ kết quả cũ', async () => {
    const t = await open([guard('a')]);
    expect(t.calls('guard.test')).toEqual([]);
    const input = t.q.getByLabelText('Input mẫu (JSON)');
    fireEvent.change(input, { target: { value: '{"file_path": "C:\\\\Users\\\\me\\\\.ssh\\\\id_rsa"}' } });
    await t.user.click(t.button('Thử guard'));
    const result = await t.q.findByRole('region', { name: 'Kết quả thử guard' });
    expect(t.calls('guard.test')).toEqual([{ tool: 'Read', input: { file_path: 'C:\\Users\\me\\.ssh\\id_rsa' } }]);
    expect(within(result).getByText('Bị chặn.')).toBeTruthy();
    expect(layers(result)).toEqual([
      'Quyền của bước (profile): cho qua 0 ms', 'Danh sách nhạy cảm: chặn 0.4 msLý do: nằm trong danh sách nhạy cảm', 'Phạm vi đọc: không chạy', 'Guard a: không chạy',
    ]);
    fireEvent.change(input, { target: { value: '{"file_path": "a.ts"}' } });
    await waitFor(() => expect(t.q.queryByRole('region', { name: 'Kết quả thử guard' })).toBeNull());
  });

  it('F12 R17: guard chậm hơn 300 ms → cảnh báo đúng guard đó; đổi tool đổi input mẫu, không đè input đã sửa', async () => {
    const t = await open([guard('slow'), guard('nhanh')]);
    const input = t.q.getByLabelText<HTMLTextAreaElement>('Input mẫu (JSON)');
    const tool = t.q.getByLabelText('Tool');
    fireEvent.change(tool, { target: { value: 'Bash' } });
    expect(JSON.parse(input.value)).toEqual({ command: 'cat notes.txt' });
    await t.user.click(t.button('Thử guard'));
    const items = within(await t.q.findByRole('region', { name: 'Kết quả thử guard' })).getAllByRole('listitem');
    expect(items.map((l) => l.textContent?.includes('Chậm hơn 300 ms'))).toEqual([false, false, false, true, false]);
    fireEvent.change(input, { target: { value: '{"command": "cua toi"}' } });
    fireEvent.change(tool, { target: { value: 'Read' } });
    expect(input.value).toBe('{"command": "cua toi"}');
    // JSON hỏng / không phải object → không thử được.
    for (const bad of ['{', '[1]', '"x"', 'null']) {
      fireEvent.change(input, { target: { value: bad } });
      expect(t.button('Thử guard').disabled, bad).toBe(true);
    }
    expect(t.q.getByRole('alert').textContent).toContain('object JSON');
  });

  it('F12 R17: chọn project → guard .aidev/ chỉ xem kèm nguồn và cảnh báo spawn; thử guard gửi đúng project; engine từ chối → báo lý do', async () => {
    const t = await open([], {
      'project.config': () => fakeProjectConfig({ guards: { items: [{ name: 'cua-nhom', run: ['node', 'x.js'], mode: 'spawn', timeout: 5, source: 'team' }], errors: [] } }),
      'guard.test': () => {
        throw new ApiFailure(apiError('unsupported', 'x', { reason: 'too_many_guards' }));
      },
    });
    expect(t.calls('project.config')).toEqual([]);
    await waitFor(() => expect(t.q.getByRole('option', { name: 'api' })).toBeTruthy());
    fireEvent.change(t.q.getByLabelText('Project để xem và thử'), { target: { value: FAKE_PROJECT_IDS.api } });
    const row = (await t.q.findByRole('rowheader', { name: 'cua-nhom' })).closest('tr') as HTMLElement;
    expect(row.textContent).toContain('Bản nhóm');
    expect(row.querySelectorAll('button, input')).toHaveLength(0);
    expect(t.q.getByText('Guard chạy mới mỗi lần gọi tool, làm agent chậm: cua-nhom.')).toBeTruthy();
    await t.user.click(t.button('Thử guard'));
    expect((await t.q.findByRole('alert')).textContent).toContain('too_many_guards');
    expect(t.calls('guard.test')).toEqual([expect.objectContaining({ projectId: FAKE_PROJECT_IDS.api })]);
  });
});

describe('guard-model (T-12-38)', () => {
  it('tham số có xuống dòng không bị tách khi không sửa ô lệnh; applyGuardOp chặn trùng tên, đầy, guard đã đổi', () => {
    const g = guard('a', { run: ['node', '-e', 'a\nb'] });
    expect(argvOf(draftOf(g).run, g)).toEqual(g.run);
    expect(argvOf('node\r\n x y ', g)).toEqual(['node', ' x y ']);
    expect(parseDraft(draftOf(g), g, ['b'])).toEqual({ guard: g });
    expect(parseDraft({ ...draftOf(g), timeout: '' }, g, [])).toEqual({ errors: { timeout: 'invalid' } });
    const list = [g, guard('b')];
    expect(applyGuardOp(list, { type: 'add', guard: guard('b') })).toBeNull();
    expect(applyGuardOp(Array.from({ length: GUARDS_MAX }, (_, i) => guard(`g${i}`)), { type: 'add', guard: guard('x') })).toBeNull();
    expect(applyGuardOp(list, { type: 'edit', shown: g, guard: guard('b') })).toBeNull();
    expect(applyGuardOp(list, { type: 'move', shown: g, by: -1 })).toBeNull();
    expect(applyGuardOp(list, { type: 'toggle', shown: { ...g, enabled: false } })).toBeNull();
    expect(parseInput('{"a":1}')).toEqual({ a: 1 });
  });
});
