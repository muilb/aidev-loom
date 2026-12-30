// @vitest-environment jsdom
// Chỗ các phần của màn soạn gặp nhau: kiểm lỗi (T-05-29), tab prompt (T-05-30), hỏi khi file đổi (T-05-31), chạy thử (T-05-32).
// F05 R4, R6, R7, R10; AC-05-05, AC-05-10, AC-05-13.
import type { ApiInput, ApiOutput } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { button, editor, openEditor, replace, saveError, stubEditorDom, tab, text, TWO, type OpenOpts } from './f05-editor-fixture.tsx';

beforeAll(stubEditorDom);
afterEach(cleanup);

type Opened = Awaited<ReturnType<typeof openEditor>>;
const inputs = <N extends 'workflow.validate' | 'workflow.dryRun'>(t: Opened, name: N) => t.engine.calls.filter((c) => c.name === name).map((c) => c.input as ApiInput<N>);
const paths = (i: { prompts?: readonly { path: string }[] | undefined } | undefined) => i?.prompts?.map((p) => p.path);
const steps = () => [...screen.getByRole('table', { name: 'Các bước' }).querySelectorAll('[data-step]')].map((r) => r.getAttribute('data-step'));
const panel = () => document.querySelector<HTMLElement>('[role=tabpanel]:not([hidden])');
const selected = () => screen.getAllByRole('tab').find((x) => x.getAttribute('aria-selected') === 'true')?.textContent;
const listIssues = async (t: Opened, name: string) => t.user.click(await screen.findByRole('button', { name }));

/** Bản trên đĩa đổi: bước `sua` thành `kiem`. */
function changeOutside(t: Opened) {
  t.fake.mine.put('cua-toi', { ...TWO, yaml: TWO.yaml.replace('id: sua', 'id: kiem').replace('Bản của tôi', 'Sửa ngoài') });
  act(() => t.engine.emit('workflows', [{ type: 'workflows_changed', ids: ['cua-toi'] }]));
}

describe('Danh sách lỗi và các tab (F05 R4, R6)', () => {
  it('đang ở tab prompt mà chọn lỗi của YAML → về tab Workflow, con trỏ và focus ở đúng dòng', async () => {
    const t = await openEditor();
    await editor();
    await replace(/( {2}- id: sua\n {4}uses: )agent/, '$1agnt');
    await screen.findByRole('button', { name: '1 lỗi' });
    await t.user.click(tab('soat.md'));
    await listIssues(t, '1 lỗi');
    await t.user.click(screen.getByRole('button', { name: /Không có loại bước này/ }));
    expect(selected()).toBe('Workflow');
    const view = await editor();
    expect(view.state.sliceDoc(view.state.selection.main.head).startsWith('agnt')).toBe(true);
    expect(view.dom.contains((view.root as ShadowRoot).activeElement)).toBe(true);
  });

  it('AC-05-10: lỗi về file prompt → mở tab của đúng file đó, tạo được ngay; tạo xong thì hết lỗi', async () => {
    const t = await openEditor();
    await editor();
    await replace('prompts/sua.md', 'prompts/moi.md');
    await listIssues(t, '1 lỗi');
    await t.user.click(screen.getByRole('button', { name: /Không tìm thấy file prompt này/ }));
    expect(selected()).toContain('moi.md');
    expect(document.activeElement).toBe(panel());
    await t.user.click(button('Tạo file prompt'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /lỗi$/ })).toBeNull());
    expect(selected()).toContain('moi.md');
  });

  it('NFR-09: đang đứng ở danh sách, từ tab prompt, mà hết lỗi → focus vào tab đang mở, không đổi tab', async () => {
    let issues: ApiOutput<'workflow.validate'>['issues'] = [{ severity: 'error', code: 'unknown_step_type', path: ['steps', 0, 'uses'], line: 6, column: 1, message: 'x' }];
    const t = await openEditor({ over: () => ({ 'workflow.validate': () => ({ issues, steps: [] }) }) });
    await editor();
    await t.user.click(tab('soat.md'));
    await listIssues(t, '1 lỗi');
    issues = [];
    act(() => t.engine.emit('workflows', [{ type: 'workflows_changed', ids: ['khac'] }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: '1 lỗi' })).toBeNull());
    expect(selected()).toBe('soat.md');
    expect(document.activeElement).toBe(panel());
  });
});

describe('Kiểm, chạy thử và Lưu gửi cùng một bộ prompt (F05 R6)', () => {
  it('file không còn dùng thì không gửi; file có chữ vừa gõ thì gửi, như lúc Lưu; sửa prompt thì kiểm lại', async () => {
    const t = await openEditor();
    await editor();
    await waitFor(() => expect(paths(inputs(t, 'workflow.validate').at(-1))).toEqual(['prompts/soat.md', 'prompts/sua.md']));
    await t.user.click(tab('soat.md'));
    await replace('Prompt', 'Đọc kỹ');
    await waitFor(() => expect(inputs(t, 'workflow.validate').at(-1)?.prompts?.[0]?.text).toBe('Đọc kỹ của bước soat\n'));
    await t.user.click(tab('Workflow'));
    await replace(/ {2}- id: sua\n.*\n.*\n/, '');
    await waitFor(() => expect(paths(inputs(t, 'workflow.validate').at(-1))).toEqual(['prompts/soat.md']));
    await t.user.click(button('Chạy thử'));
    await t.user.click(await screen.findByRole('button', { name: 'Chạy' }));
    await screen.findByText(/Chạy tới hết/);
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    const save = t.calls('workflow.save')[0];
    expect(inputs(t, 'workflow.validate').at(-1)).toMatchObject({ yaml: save?.yaml, prompts: save?.prompts });
    expect(inputs(t, 'workflow.dryRun')[0]).toMatchObject({ yaml: save?.yaml, prompts: save?.prompts });
  });

  it('bỏ dòng trỏ tới một file vừa gõ → vẫn gửi file đó như Lưu sẽ gửi', async () => {
    const t = await openEditor();
    await editor();
    await t.user.click(tab('sua.md'));
    await replace('Prompt', 'Vừa gõ');
    await t.user.click(tab('Workflow'));
    await replace(/ {2}- id: sua\n.*\n.*\n/, '');
    await waitFor(() => expect(inputs(t, 'workflow.validate').at(-1)?.yaml).not.toContain('id: sua'));
    expect(paths(inputs(t, 'workflow.validate').at(-1))).toEqual(['prompts/soat.md', 'prompts/sua.md']);
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(paths(t.calls('workflow.save')[0])).toEqual(['prompts/soat.md', 'prompts/sua.md']));
  });
});

describe('File prompt đã có trên đĩa (F05 R6, R8)', () => {
  const OTHER = { yaml: TWO.yaml.replace('id: cua-toi', 'id: khac').replace('Bản của tôi', 'Bản khác').replaceAll('prompts/', 'prompts/khac/'), prompts: [{ path: 'prompts/khac/soat.md', text: 'Của bản khác\n' }, { path: 'prompts/khac/sua.md', text: 'x' }] };

  it('Lưu bị từ chối → nêu tên file và cách gỡ, mở tab của file đó, giữ focus, không ghi đè; đổi tên file thì lưu được', async () => {
    const t = await openEditor({ workflows: { mine: [TWO, OTHER] } });
    await editor();
    await replace('prompts/sua.md', 'prompts/khac/soat.md');
    await t.user.click(tab(/khac\/soat\.md/));
    await t.user.click(button('Tạo file prompt'));
    await replace(/^/, 'Của tôi');
    await t.user.click(tab('Workflow'));
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(saveError()).toContain('file prompts/khac/soat.md đã có trên đĩa'));
    expect(saveError()).toContain('Hãy đổi tên file ở dòng prompt_file');
    expect(selected()).toContain('soat.md');
    expect(await text()).toBe('Của tôi');
    expect(panel()?.contains(document.activeElement)).toBe(false);
    expect(t.fake.mine.text('khac')?.prompts[0]?.text).toBe('Của bản khác\n');

    // Người dùng sang tab khác thì ở nguyên đó, không bị kéo về.
    await t.user.click(tab('Workflow'));
    expect(selected()).toBe('Workflow');
    await replace('prompts/khac/soat.md', 'prompts/moi.md');
    await t.user.click(tab(/moi\.md/));
    await t.user.click(button('Tạo file prompt'));
    await t.user.click(tab(/khac\/soat\.md/));
    await t.user.click(button('Bỏ phần đã sửa'));
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.fake.mine.text('khac')?.prompts[0]?.text).toBe('Của bản khác\n');
  });
});

describe('File đổi ngoài app khi đang chạy thử (F05 R7, R10; AC-05-13)', () => {
  async function trying(o?: OpenOpts) {
    const t = await openEditor(o);
    await editor();
    await replace('id: soat', 'id: doc');
    await waitFor(() => expect(steps()).toEqual(['doc', 'sua']));
    await t.user.click(button('Chạy thử'));
    return { ...t, run: async () => t.user.click(await screen.findByRole('button', { name: 'Chạy' })) };
  }
  const result = () => within(screen.getByRole('table', { name: 'Các bước đã đi qua' })).getAllByRole('rowheader').map((x) => x.textContent);
  const box = () => screen.findByRole('region', { name: 'File đã đổi ngoài màn soạn' });

  it('đang hỏi: xem trước và chạy thử theo bản đang sửa; Tải bản trên đĩa: kiểm lại theo bản mới, kết quả cũ ghi rõ là của lần trước', async () => {
    const t = await trying();
    changeOutside(t);
    const ask = await box();
    expect(steps()).toEqual(['doc', 'sua']);
    await t.run();
    await screen.findByText(/Chạy tới hết/);
    expect(result()).toEqual(['doc', 'sua']);
    expect(inputs(t, 'workflow.dryRun')[0]?.yaml).toContain('id: doc');
    expect(screen.queryByText(/Kết quả của lần chạy trước/)).toBeNull();

    await t.user.click(within(ask).getByRole('button', { name: 'Tải bản trên đĩa' }));
    expect(screen.getByText(/Kết quả của lần chạy trước/)).toBeTruthy();
    await waitFor(() => expect(steps()).toEqual(['soat', 'kiem']));
    expect(inputs(t, 'workflow.validate').at(-1)?.yaml).toBe(await text());
    await t.run();
    await waitFor(() => expect(result()).toEqual(['soat', 'kiem']));
    expect(screen.queryByText(/Kết quả của lần chạy trước/)).toBeNull();
  });

  it('Giữ bản đang sửa → kết quả chạy thử vẫn là của đúng bản đó, không ghi là cũ', async () => {
    const t = await trying();
    await t.run();
    await screen.findByText(/Chạy tới hết/);
    changeOutside(t);
    await t.user.click(within(await box()).getByRole('button', { name: 'Giữ bản đang sửa' }));
    expect(steps()).toEqual(['doc', 'sua']);
    expect(result()).toEqual(['doc', 'sua']);
    expect(screen.queryByText(/Kết quả của lần chạy trước/)).toBeNull();
  });

  it('câu trả lời của bản cũ về sau khi đã tải bản mới → bỏ, không hiện như của bản mới', async () => {
    let answer: (o: ApiOutput<'workflow.dryRun'>) => void = () => {};
    const t = await trying({ over: () => ({ 'workflow.dryRun': () => new Promise((r) => (answer = r)) }) });
    await t.run();
    changeOutside(t);
    await t.user.click(within(await box()).getByRole('button', { name: 'Tải bản trên đĩa' }));
    await act(async () => answer({ runs: [{ stepId: 'doc', attempt: 1, result: 'passed' }], end: { state: 'succeeded', reason: null } }));
    expect(screen.getByText(/kết quả đó đã bị bỏ/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Các bước đã đi qua' })).toBeNull();
  });
});
