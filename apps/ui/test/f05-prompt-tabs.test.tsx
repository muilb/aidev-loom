// @vitest-environment jsdom
// T-05-30: tab file prompt cạnh tab workflow (F05 R6, R8; AC-05-10).
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { promptFiles, withoutTyped, withPrompt } from '../src/screens/workflows/editor/prompt-files.ts';
import { button, editor, fail, openEditor, replace, saveError, stubEditorDom, tab, text, TWO } from './f05-editor-fixture.tsx';

beforeAll(stubEditorDom);
afterEach(cleanup);

/** Bỏ bước `sua` cùng dòng `prompt_file` của nó. */
const DROP_SUA = [/ {2}- id: sua\n.*\n.*\n/, ''] as const;
const tabs = () => screen.getAllByRole('tab').map((x) => x.textContent);

describe('Tab file prompt', () => {
  it('AC-05-10: mỗi file prompt một tab, chữ thường; sửa cả workflow và prompt rồi Lưu một lần', async () => {
    const t = await openEditor();
    await editor();
    expect(tabs()).toEqual(['Workflow', 'soat.md', 'sua.md']);
    await t.user.click(tab('soat.md'));
    expect(await text()).toBe('Prompt của bước soat\n');
    const box = document.querySelector('[role=tabpanel]:not([hidden]) .code-editor')?.shadowRoot?.querySelector('[role=textbox]');
    expect(box?.getAttribute('aria-label')).toBe('Nội dung prompt prompts/soat.md');
    await replace('Prompt', 'Đọc kỹ rồi');
    expect(tab(/soat\.md/).textContent).toContain('có thay đổi chưa lưu');
    expect(tab(/sua\.md/).textContent).toBe('sua.md');
    expect(screen.getAllByText('chưa lưu')).toHaveLength(2);
    await t.user.click(tab('Workflow'));
    await replace('title: Bản của tôi', 'title: Bản hai');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    const sent = t.calls('workflow.save');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.yaml).toContain('Bản hai');
    expect(sent[0]?.prompts).toEqual([{ path: 'prompts/soat.md', text: 'Đọc kỹ rồi của bước soat\n' }, { path: 'prompts/sua.md', text: 'Prompt của bước sua\n' }]);
    expect(screen.queryByText('chưa lưu')).toBeNull();
    expect(tabs()).toEqual(['Workflow', 'soat.md', 'sua.md']);
  });

  it('F05 R6: chuyển tab bằng phím mũi tên; sửa rồi trả lại đúng chữ cũ thì hết "chưa lưu"', async () => {
    const t = await openEditor();
    await editor();
    await t.user.click(tab('Workflow'));
    await t.user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(tab('soat.md'));
    await replace('Prompt', 'x');
    expect(button('Lưu').disabled).toBe(false);
    await replace('x', 'Prompt');
    expect(button('Lưu').disabled).toBe(true);
    expect(screen.queryByText('chưa lưu')).toBeNull();
  });

  it('F05 R6: giữ kiểu xuống dòng Windows của file prompt', async () => {
    const t = await openEditor({ workflows: { mine: [{ ...TWO, prompts: [{ path: 'prompts/soat.md', text: 'a\r\nb\r\n' }, { path: 'prompts/sua.md', text: 'x' }] }] } });
    await editor();
    await t.user.click(tab('soat.md'));
    await replace('b', 'b\nc');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.fake.mine.text('cua-toi')?.prompts[0]?.text).toBe('a\r\nb\r\nc\r\n');
  });

  it('AC-05-10: trỏ tới file chưa có → tab báo "chưa có", tạo và viết ngay tại đó rồi Lưu; focus không rơi', async () => {
    const t = await openEditor();
    await editor();
    await replace('prompts/sua.md', 'prompts/moi.md');
    expect(tabs()).toEqual(['Workflow', 'soat.md', 'moi.md chưa có', 'sua.md không dùng']);
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(saveError()).toContain('prompts/moi.md'));
    await t.user.click(tab(/moi\.md/));
    await t.user.click(button('Tạo file prompt'));
    expect(document.activeElement).toBe(screen.getByRole('tabpanel'));
    await editor().then((v) => v.dispatch({ changes: { from: 0, insert: 'Prompt mới' } }));
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.calls('workflow.save').at(-1)?.prompts).toEqual([{ path: 'prompts/soat.md', text: 'Prompt của bước soat\n' }, { path: 'prompts/moi.md', text: 'Prompt mới' }]);
    await waitFor(() => expect(tabs()).toEqual(['Workflow', 'soat.md', 'moi.md']));
  });

  it('F05 R6: đường dẫn sai luật → nói cách viết đúng, không cho tạo', async () => {
    const t = await openEditor();
    await editor();
    await replace('prompts/sua.md', 'prompts/aux.md');
    await t.user.click(tab(/aux\.md/));
    expect(screen.getByRole('tabpanel').textContent).toContain('Tên file này không dùng được.');
    expect(screen.queryByRole('button', { name: 'Tạo file prompt' })).toBeNull();
    await t.user.click(tab('Workflow'));
    await replace('prompts/aux.md', 'prompts/khac.yaml');
    await t.user.click(tab(/khac\.yaml/));
    expect(screen.getByRole('tabpanel').textContent).toContain('không được có đuôi .yaml');
  });

  it('F05 R8: prompt quá 64 KB → Lưu tắt, câu lỗi nêu tên file và thấy được từ tab workflow; rút ngắn thì lưu được', async () => {
    const t = await openEditor();
    await editor();
    await t.user.click(tab('soat.md'));
    await replace(/[^]*/, 'á'.repeat(33 * 1024));
    await t.user.click(tab('Workflow'));
    expect(screen.getByText(/Prompt dài quá 64 KB/).textContent).toContain('prompts/soat.md');
    expect(button('Lưu').disabled).toBe(true);
    await t.user.click(tab(/soat\.md/));
    await replace(/[^]*/, 'ngắn');
    expect(screen.queryByText(/dài quá/)).toBeNull();
    expect(button('Lưu').disabled).toBe(false);
  });
});

describe('Bỏ dòng trỏ tới một prompt', () => {
  it('F05 R8: chưa gõ gì vào prompt đó → Lưu một lần, không gửi nó, không hỏi', async () => {
    const t = await openEditor();
    await editor();
    await replace(...DROP_SUA);
    expect(tabs()).toEqual(['Workflow', 'soat.md', 'sua.md không dùng']);
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.calls('workflow.save').map((c) => c.prompts.map((p) => p.path))).toEqual([['prompts/soat.md']]);
    expect(tabs()).toEqual(['Workflow', 'soat.md']);
  });

  it('F05 R8: đã gõ vào prompt đó → hỏi trước, chưa ghi gì; Soạn tiếp giữ nguyên chữ; đồng ý thì lưu và bỏ', async () => {
    const t = await openEditor();
    await editor();
    await t.user.click(tab('sua.md'));
    await replace('Prompt', 'Chữ quý');
    await t.user.click(tab('Workflow'));
    await replace(...DROP_SUA);
    await t.user.click(button('Lưu'));
    const dialog = await screen.findByRole('alertdialog', { name: 'Lưu mà bỏ phần đã sửa trong prompt?' });
    expect(dialog.textContent).toContain('prompts/sua.md');
    expect(t.fake.mine.text('cua-toi')?.yaml).toBe(TWO.yaml);
    await t.user.click(within(dialog).getByRole('button', { name: 'Soạn tiếp' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.querySelector('.wf-editor-pane')?.contains(document.activeElement)).toBe(true);
    expect(saveError()).toBe('');
    await t.user.click(tab(/sua\.md/));
    expect(await text()).toContain('Chữ quý');

    await t.user.click(button('Lưu'));
    await t.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Lưu và bỏ phần đó' }));
    await screen.findByText('Đã lưu.');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(t.fake.mine.text('cua-toi')?.prompts.map((p) => p.path)).toEqual(['prompts/soat.md']);
    expect(tabs()).toEqual(['Workflow', 'soat.md']);
  });

  it('F05 R6: "Bỏ phần đã sửa" trả về chữ trên đĩa, focus về tab workflow; viết lại dòng đó thì prompt trở lại', async () => {
    const t = await openEditor();
    await editor();
    await t.user.click(tab('sua.md'));
    await replace('Prompt', 'Chữ quý');
    await t.user.click(tab('Workflow'));
    await replace('prompts/sua.md', 'prompts/soat.md');
    await t.user.click(tab(/sua\.md/));
    await t.user.click(button('Bỏ phần đã sửa'));
    expect(document.activeElement).toBe(tab('Workflow'));
    await t.user.click(tab(/sua\.md/));
    expect(await text()).toBe('Prompt của bước sua\n');
    await t.user.click(tab('Workflow'));
    await replace(/(id: sua[^]*)prompts\/soat\.md/, '$1prompts/sua.md');
    expect(screen.queryByText('chưa lưu')).toBeNull();
  });

  it('F05 R8: engine thấy file còn dùng mà giao diện không đọc ra → gửi lại đủ, không mất prompt', async () => {
    const asked: string[][] = [];
    const t = await openEditor();
    await editor();
    // Engine giả đọc như giao diện nên dựng trả lời "thiếu" bằng tay.
    t.engine.handle('workflow.save', (i) => {
      asked.push(i.prompts.map((p) => p.path));
      if (i.prompts.length < 2) fail('validation_failed', { reason: 'prompts_mismatch', details: { missing: 'prompts/sua.md' } })();
      return { id: 'cua-toi', hash: 'a'.repeat(64) };
    });
    await replace(...DROP_SUA);
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(asked).toEqual([['prompts/soat.md'], ['prompts/soat.md', 'prompts/sua.md']]));
  });

  it('F05 R8: gõ thêm vào prompt trong lúc đang lưu → giữ chữ mới', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const t = await openEditor({ over: (real) => ({ 'workflow.save': async (i) => (await gate, real.handlers['workflow.save'](i)) }) });
    await editor();
    await t.user.click(tab('soat.md'));
    await replace('Prompt', 'Lần một');
    await t.user.click(button('Lưu'));
    await replace('Lần một', 'Lần hai');
    release();
    await waitFor(() => expect(t.fake.mine.text('cua-toi')?.prompts[0]?.text).toContain('Lần một'));
    await waitFor(() => expect(button('Lưu').disabled).toBe(false));
    expect(await text()).toContain('Lần hai');
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(t.fake.mine.text('cua-toi')?.prompts[0]?.text).toContain('Lần hai'));
  });
});

describe('promptFiles', () => {
  const disk = { ...TWO, hash: 'h' };
  it('F05 R6: `\\` với `/`, hoa với thường là một file; tổng quá 256 KB thì chỉ ra file làm vượt', () => {
    const yaml = TWO.yaml.replace('prompts/soat.md', 'Prompts\\Soat.md');
    expect(promptFiles({ ...disk, yaml }, disk).map((f) => [f.key, f.used, f.text !== null])).toEqual([['prompts/soat.md', true, true], ['prompts/sua.md', true, true]]);
    const big = Array.from({ length: 5 }, (_, i) => ({ path: `p${i}.md`, text: 'x'.repeat(60 * 1024) }));
    const files = promptFiles({ yaml: big.map((p) => `prompt_file: ${p.path}`).join('\n'), prompts: big, hash: null }, null);
    expect(files.map((f) => f.problem)).toEqual([null, null, null, null, 'total']);
  });
  it('bản sao chưa lưu: prompt chép từ bản gốc chưa tính là đã gõ; gõ rồi bỏ thì về như cũ', () => {
    const copy = { ...TWO, hash: null };
    expect(promptFiles(copy, null).map((f) => [f.typed, f.changed])).toEqual([[false, false], [false, false]]);
    const file = { key: 'prompts/soat.md', path: 'prompts/soat.md' };
    const typed = { ...copy, ...withPrompt(copy, file, 'mới') };
    expect(promptFiles(typed, null)[0]).toMatchObject({ text: 'mới', typed: true });
    expect(withoutTyped({ ...typed, hash: 'h' }, disk, file.key)).toEqual({ prompts: TWO.prompts, touched: [] });
  });
});
