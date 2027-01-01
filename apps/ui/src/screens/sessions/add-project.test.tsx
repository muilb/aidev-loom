// @vitest-environment jsdom
// T-01-06: "+ Thêm project" ở cuối cây → luồng thêm project (F12 R1, R2) → project mới thành project đang chọn.
import type { ApiOutput } from '@aidev/contracts';
import type { FakeHandlers } from '../../dev/fake-engine.ts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, renderShellApp } from '../../../test/shell/helpers.tsx';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { createFakeProjects } from '../projects/fake.ts';
import { registerFakeSessions, type FakeTreeStore } from './fake/engine.ts';
import { registerFakeTranscript } from './fake/transcript.ts';
import { fakeNode, fakeProject } from './fake/tree.ts';
import { installFakeLayout } from './test-utils.tsx';

beforeAll(() => {
  installFakeLayout(8000);
  installDomStubs();
});
afterEach(cleanup);

/** Cây + màn Projects dùng chung một kho project: project đăng ký xong có thư mục (rỗng) trong cây. */
function engineWith(warnings?: ApiOutput<'project.register'>['warnings']) {
  const zeta = fakeProject(1, 'zeta');
  const tree: FakeTreeStore = { chats: 0, loose: [fakeNode(1, { title: 'Sửa lỗi đăng nhập' })], projects: [{ project: zeta, roots: [] }] };
  const projects = createFakeProjects([]);
  const register: FakeHandlers['project.register'] = (input) => {
    const out = projects.handlers['project.register']?.(input);
    if (!out || out instanceof Promise) throw new Error('fake');
    tree.projects.push({ project: { id: out.project.id, name: out.project.name, path: out.project.path }, roots: [] });
    return warnings ? { ...out, warnings } : out;
  };
  const engine = createFakeEngine({ handlers: { ...projects.handlers, 'project.register': register } });
  registerFakeSessions(engine, tree);
  registerFakeTranscript(engine, new Map());
  return engine;
}

describe('"+ Thêm project" ở cuối cây (F01 R1)', () => {
  it('AC-01-14: mở luồng thêm project; thêm xong → thư mục mới theo thứ tự tên và thành project đang chọn', async () => {
    const user = userEvent.setup();
    const engine = engineWith();
    await renderShellApp('vi', { engine });
    await user.click(await screen.findByRole('treeitem', { name: /\+ Thêm project/ }, { timeout: 5000 }));

    const dialog = await screen.findByRole('dialog', { name: 'Thêm project' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Đường dẫn thư mục repo' }), 'C:/src/alpha');
    await user.click(within(dialog).getByRole('button', { name: 'Thêm' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Tin cậy project này' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const tree = within(screen.getByRole('tree'));
    await waitFor(() => expect(tree.getByRole('treeitem', { name: /alpha/ })).toBeTruthy());
    const names = tree.getAllByRole('treeitem').map((i) => i.textContent ?? '');
    expect(names.findIndex((n) => n.includes('alpha'))).toBeLessThan(names.findIndex((n) => n.includes('zeta')));
    // Project đang chọn (F16 R5) hiện ở thanh trạng thái.
    await waitFor(() => expect(within(screen.getByRole('contentinfo')).getByText(/alpha/)).toBeTruthy());
    expect(engine.calls.filter((c) => c.name === 'project.register')).toHaveLength(1);
  });

  it('T-12-64: không hỏi được remote → vẫn thêm được, nói rõ đang dùng branch nào trên máy và cấu hình nhóm có thể cũ', async () => {
    const user = userEvent.setup();
    const engine = engineWith(['no_remote_default_branch', 'fetch_failed']);
    await renderShellApp('vi', { engine });
    await user.click(await screen.findByRole('treeitem', { name: /\+ Thêm project/ }, { timeout: 5000 }));
    const dialog = await screen.findByRole('dialog', { name: 'Thêm project' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Đường dẫn thư mục repo' }), 'C:/src/alpha');
    await user.click(within(dialog).getByRole('button', { name: 'Thêm' }));
    expect(await within(dialog).findByText(/Đang dùng branch main trên máy; đổi được ở tab Tổng quan/)).toBeTruthy();
    expect(within(dialog).getByText(/cấu hình nhóm có thể cũ/)).toBeTruthy();
  });

  it('F12 R1: huỷ ở bước chọn thư mục → đóng hộp thoại, không đăng ký project', async () => {
    const user = userEvent.setup();
    const engine = engineWith();
    await renderShellApp('vi', { engine });
    await user.click(await screen.findByRole('treeitem', { name: /\+ Thêm project/ }, { timeout: 5000 }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(engine.calls.some((c) => c.name === 'project.register')).toBe(false);
  });
});
