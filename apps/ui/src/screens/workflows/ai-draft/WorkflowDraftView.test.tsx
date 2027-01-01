// @vitest-environment jsdom
// Mở bản nháp của AI trong ô soạn (F05 R12, AC-05-23), với engine giả và kho bản nháp thật.
import type { WorkflowDraftBlock } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { ShellContext, type ShellApi } from '../../../shell/context.tsx';
import { createDraftStore, DraftContext } from '../../../shell/drafts.ts';
import { renderWithEngine } from '../../sessions/test-utils.tsx';
import { myDrafts } from '../editor/my-drafts.ts';
import { createFakeWorkflows } from '../fake.ts';
import WorkflowDraftView from './WorkflowDraftView.tsx';

afterEach(cleanup);

const PROJECT = '01J00000000000000000000PRJ';
const FROM = { sessionId: '01J00000000000000000000SES', stepRunId: '01J00000000000000000000RVN', turn: 3 };
const blockOf = (id: string, onFail = ''): WorkflowDraftBlock => ({
  yaml: `schema: aidev/workflow@1\nid: ${id}\ntitle: Sửa lỗi kho\nsteps:\n  - id: code\n    uses: agent\n    with: { role: implementer, profile: workspace-write, prompt_file: prompts/code.md }\n  - id: kiem\n    uses: check\n${onFail}    with: { checks: [unit] }\n`,
  prompts: [{ path: 'prompts/code.md', text: 'Sửa đúng một lỗi.' }],
  why: [{ step: 'code', reason: 'Sửa trước.' }], map: [], missing: ['Gửi thư cho khách'],
});

function setup({ block = blockOf('sua-loi'), windowKind = 'main' as ShellApi['windowKind'], ask = vi.fn(() => Promise.resolve()), over = {} } = {}) {
  const engine = createFakeEngine({ handlers: { ...createFakeWorkflows().handlers, ...over } });
  const store = createDraftStore();
  const shell = { windowKind, setExtra: vi.fn(), navigate: vi.fn() };
  const onClose = vi.fn();
  const at = (activeScreen: ShellApi['activeScreen']) => (
    <ShellContext value={{ ...shell, activeScreen } as unknown as ShellApi}>
      <DraftContext value={store}>
        <WorkflowDraftView projectId={PROJECT} block={block} from={FROM} canSend ask={ask} onClose={onClose} />
      </DraftContext>
    </ShellContext>
  );
  const { unmount, rerender } = renderWithEngine(at('sessions'), { engine });
  return { engine, store, shell, onClose, ask, unmount, goTo: (s: ShellApi['activeScreen']) => rerender(at(s)) };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const checked = () => screen.findByText(/^Chạy tới hết workflow/);

describe('mở bản nháp của AI trong ô soạn', () => {
  it('AC-05-23: thành bản mới chưa lưu, phải xác nhận khi Lưu; không gọi lệnh ghi nào', async () => {
    const t = setup();
    await checked();
    fireEvent.click(button('Mở trong ô soạn'));
    await waitFor(() => expect(t.shell.navigate).toHaveBeenCalledWith('workflows'));
    expect(myDrafts(t.store)).toMatchObject([{ id: 'sua-loi', draft: { hash: null, base: 'unconfirmed', prompts: [{ path: 'prompts/sua-loi/code.md', text: 'Sửa đúng một lỗi.' }] } }]);
    expect(myDrafts(t.store)[0]?.draft.yaml).toContain('prompt_file: prompts/sua-loi/code.md');
    expect(t.shell.setExtra).toHaveBeenCalledWith({ workflows: { projectId: PROJECT, workflow: { source: 'user', id: 'sua-loi' } } });
    expect(t.onClose).toHaveBeenCalledOnce();
    expect(t.engine.calls.map((c) => c.name).filter((n) => /save|trust|delete/.test(n))).toEqual([]);
  });

  it('F05 R12: trùng id thì đổi tên như Nhân bản, bản đang có không bị thay', async () => {
    const t = setup({ block: blockOf('implement') });
    await checked();
    fireEvent.click(button('Mở trong ô soạn'));
    await waitFor(() => expect(myDrafts(t.store).map((d) => d.id)).toEqual(['implement-2']));
    expect(myDrafts(t.store)[0]?.draft.yaml).toContain('id: implement-2');
  });

  it('F05 R12: không đọc được danh sách workflow thì báo, ở lại màn này và bấm lại được', async () => {
    const t = setup({ over: { 'workflow.list': () => { throw Object.assign(new Error('x'), { code: 'internal' }); } } });
    await checked();
    fireEvent.click(button('Mở trong ô soạn'));
    await screen.findByText(/^Không mở được trong ô soạn/);
    expect([myDrafts(t.store).length, t.onClose.mock.calls.length, button('Mở trong ô soạn').disabled]).toEqual([0, 0, false]);
  });

  // Sang màn khác thì khung chỉ ẩn màn chat, bản xem nháp vẫn còn đó.
  it.each([['đóng', false], ['T-05-65: sang Settings', true]])('AC-05-23: rời màn xem khi engine chưa trả lời thì thôi: không tạo bản nháp, không nhảy sang Workflows (%s)', async (_, hidden) => {
    let answer: () => unknown = () => undefined;
    const real = createFakeWorkflows().handlers['workflow.list'];
    let hold = false;
    const t = setup({ over: { 'workflow.list': (i: Parameters<typeof real>[0]) => (hold ? new Promise((done) => (answer = () => done(real(i)))) : real(i)) } });
    await checked();
    hold = true;
    const asked = () => t.engine.calls.filter((c) => c.name === 'workflow.list').length;
    const before = asked();
    fireEvent.click(button('Mở trong ô soạn'));
    await waitFor(() => expect(asked()).toBe(before + 1));
    if (hidden) t.goTo('settings');
    else t.unmount();
    await act(async () => {
      answer();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect([myDrafts(t.store).length, t.shell.navigate.mock.calls.length, t.onClose.mock.calls.length]).toEqual([0, 0, 0]);
    if (hidden) expect(button('Mở trong ô soạn').disabled).toBe(false);
  });

  it('F16 R12: ở cửa sổ riêng của session thì nhờ cửa sổ làm việc mở, chỉ gửi chỗ của khối; ở đây không giữ bản nháp nào', async () => {
    const t = setup({ windowKind: 'session' });
    await checked();
    fireEvent.click(button('Mở trong ô soạn'));
    expect(t.shell.navigate.mock.calls).toEqual([['workflows', FROM.sessionId, { kind: 'draft', id: `${FROM.stepRunId}-3` }]]);
    expect(t.onClose).toHaveBeenCalledOnce();
    expect(myDrafts(t.store)).toEqual([]);
  });

  it('F05 R12: hiện điều AI nói app chưa làm được; gửi tin nhờ sửa xong thì về hội thoại', async () => {
    const t = setup({ block: blockOf('sua-loi', '    on_fail: { goto: khong-co, max_attempts: 2 }\n') });
    expect((await screen.findByRole('region', { name: 'App chưa làm được:' })).textContent).toContain('Gửi thư cho khách');
    fireEvent.click(await screen.findByRole('button', { name: 'Nhờ AI sửa lỗi' }));
    await waitFor(() => expect(t.onClose).toHaveBeenCalledOnce());
    expect(t.ask).toHaveBeenCalledWith([expect.stringMatching(/^Dòng \d+: goto phải trỏ/)]);
  });

  it('F05 R12: chạy thử cả lúc từng bước có on_fail trượt một lần; không tới cuối thì là lỗi của bản nháp', async () => {
    const real = createFakeWorkflows().handlers;
    const seen: unknown[] = [];
    setup({
      block: blockOf('sua-loi', '    on_fail: { goto: code, max_attempts: 2 }\n'),
      over: { 'workflow.dryRun': (i: Parameters<(typeof real)['workflow.dryRun']>[0]) => {
        seen.push(i.scenario.fail);
        return i.scenario.fail['kiem'] ? { runs: [{ stepId: 'kiem', attempt: 1, result: 'failed' }], end: { state: 'failed', reason: 'step_failed' } } : real['workflow.dryRun'](i);
      } },
    });
    expect((await screen.findByRole('region', { name: 'Bản nháp có 1 lỗi' })).textContent).toContain('Cho bước kiem trượt một lần thì chạy thử không tới cuối.');
    expect(seen).toEqual([{}, { kiem: 1 }]);
  });
});
