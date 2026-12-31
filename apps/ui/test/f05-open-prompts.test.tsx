// @vitest-environment jsdom
// T-05-38: mở file prompt đang có trên đĩa mà bản đã lưu chưa dùng, chỉ ghi đè đúng bản đã mở (F05 R6, R8). Engine giả theo
// `engine-host/src/workflow-opened.ts`.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nextPath, pruned, withMovedText, withRenamed } from '../src/screens/workflows/editor/opened-prompts.ts';
import { button, createFile, editor, fail, openEditor, replace, saveError, stubEditorDom, tab, text, TWO, type OpenOpts } from './f05-editor-fixture.tsx';

beforeAll(stubEditorDom);
afterEach(cleanup);

const FILE = 'prompts/co-san.md';
const OTHER = { yaml: TWO.yaml.replace('id: cua-toi', 'id: khac').replace('Bản của tôi', 'Bản khác').replace('prompts/soat.md', FILE).replace('prompts/sua.md', 'prompts/khac.md'), prompts: [{ path: FILE, text: 'Có sẵn\n' }, { path: 'prompts/khac.md', text: 'x' }] };
const LOOSE = { mine: [TWO], files: { [FILE]: 'Có sẵn\n' } };
const panel = () => screen.getByRole('tabpanel');
const asked = (t: Awaited<ReturnType<typeof openEditor>>) => t.engine.calls.filter((c) => c.name === 'workflow.promptFile').map((c) => (c.input as { path: string }).path);
const shared = () => screen.findByRole('region', { name: 'File prompt đang được dùng ở workflow khác' });

/** Bước `sua` trỏ sang `path`, mở tab của file đó. */
async function pointTo(path = FILE, o: OpenOpts = { workflows: LOOSE }) {
  const t = await openEditor(o);
  await editor();
  await replace('prompts/sua.md', path);
  await t.user.click(tab(new RegExp(path.split('/').at(-1) ?? '')));
  return t;
}
const opened = async () => waitFor(async () => expect(await text()).toBe('Có sẵn\n'));

describe('Mở file prompt đang có trên đĩa', () => {
  it('mở chữ của file, ghi rõ là đang có trên đĩa, chưa tính là đã gõ; sửa rồi Lưu gửi đúng hash lúc mở và ghi đè được', async () => {
    const t = await pointTo();
    await opened();
    expect(panel().textContent).toContain('File này đang có trên đĩa.');
    expect(tab(/co-san/).textContent).toBe('co-san.md');
    const { hash } = t.fake.mine.files.promptFile({ path: FILE });
    await replace('Có sẵn', 'Đã sửa');
    expect(tab(/co-san/).textContent).toContain('có thay đổi chưa lưu');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.calls('workflow.save')[0]?.opened).toEqual([{ path: FILE, hash }]);
    expect(t.fake.mine.files.text(FILE)).toBe('Đã sửa\n');
    // Giờ là file của bản đã lưu: lần sau không gửi nữa.
    await replace('Đã sửa', 'Lần hai');
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(t.calls('workflow.save')).toHaveLength(2));
    expect(t.calls('workflow.save')[1]).not.toHaveProperty('opened');
  });

  it('trỏ về file cũ → file đã mở mà chưa sửa tự ra khỏi bản nháp, hết "chưa lưu", không hỏi gì', async () => {
    const t = await pointTo();
    await opened();
    await t.user.click(tab('Workflow'));
    await replace(FILE, 'prompts/sua.md');
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Workflow', 'soat.md', 'sua.md']);
    expect(screen.queryByText('chưa lưu')).toBeNull();
  });

  it('đã sửa file vừa mở rồi bỏ dòng trỏ tới → Lưu hỏi trước; "Bỏ phần đã sửa" thì hết', async () => {
    const t = await pointTo();
    await opened();
    await replace('Có sẵn', 'Chữ quý');
    await t.user.click(tab('Workflow'));
    await replace(FILE, 'prompts/sua.md');
    await t.user.click(tab(/co-san/));
    expect(await text()).toBe('Chữ quý\n');
    await t.user.click(button('Bỏ phần đã sửa'));
    expect(screen.queryByRole('tab', { name: /co-san/ })).toBeNull();
    expect(screen.queryByText('chưa lưu')).toBeNull();
    expect(t.fake.mine.files.text(FILE)).toBe('Có sẵn\n');
  });

  it('gõ dở tên file: chỉ hỏi engine về tên cuối cùng; câu trả lời của tên cũ về muộn thì bỏ', async () => {
    const release: (() => void)[] = [];
    const t = await openEditor({
      workflows: { mine: [TWO], files: { 'prompts/a.md': 'A', 'prompts/ab.md': 'AB' } },
      over: (real) => ({ 'workflow.promptFile': async (i) => (await new Promise<void>((r) => release.push(r)), real.handlers['workflow.promptFile'](i)) }),
    });
    await editor();
    for (const [from, to] of [['sua.md', 'x.md'], ['x.md', 'xy.md'], ['xy.md', 'a.md']] as const) await replace(`prompts/${from}`, `prompts/${to}`);
    await waitFor(() => expect(asked(t)).toEqual(['prompts/a.md']));
    await replace('prompts/a.md', 'prompts/ab.md');
    await act(async () => release[0]?.());
    await waitFor(() => expect(release).toHaveLength(2));
    await act(async () => release[1]?.());
    await t.user.click(await screen.findByRole('tab', { name: 'ab.md' }));
    expect(await text()).toBe('AB');
    expect(asked(t)).toEqual(['prompts/a.md', 'prompts/ab.md']);
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Workflow', 'soat.md', 'ab.md', 'sua.md không dùng']);
  });

  it('câu trả lời về sau khi người dùng đã có chữ cho file đó → giữ chữ của người dùng', async () => {
    let files = 0;
    let release = () => {};
    const t = await pointTo('prompts/moi.md', {
      over: (real) => ({ 'workflow.promptFile': async (i) => (files++ > 0 && (await new Promise<void>((r) => (release = r))), real.handlers['workflow.promptFile'](i)) }),
    });
    await screen.findByRole('button', { name: 'Tạo file prompt' });
    t.fake.mine.files.put('prompts/moi.md', 'Trên đĩa');
    act(() => t.engine.emit('workflows', [{ type: 'workflows_changed', ids: ['cua-toi'] }]));
    await waitFor(() => expect(files).toBe(2));
    await createFile(t.user);
    await replace(/^/, 'Của tôi');
    await act(async () => release());
    expect(await text()).toBe('Của tôi');
  });

  it('không mở được → báo, không cho tạo đè; hỏi lỗi → thử lại được', async () => {
    const t = await pointTo('prompts/hong.md', { workflows: { mine: [TWO], files: { 'prompts/hong.md': null } } });
    await screen.findByText(/Đã có file này trên đĩa nhưng app không mở được/);
    expect(screen.queryByRole('button', { name: 'Tạo file prompt' })).toBeNull();
    t.engine.handle('workflow.promptFile', fail('internal'));
    await t.user.click(tab('Workflow'));
    await replace('prompts/hong.md', 'prompts/moi.md');
    await t.user.click(tab(/moi\.md/));
    await screen.findByText(/Chưa xem được file trên đĩa \(mã internal\)/);
    t.engine.handle('workflow.promptFile', fail('not_found'));
    await t.user.click(button('Thử lại'));
    await screen.findByRole('button', { name: 'Tạo file prompt' });
  });
});

describe('Workflow khác đang dùng file', () => {
  it('nêu tên workflow, không cho gõ; để nguyên nội dung thì vẫn Lưu được', async () => {
    const t = await pointTo(FILE, { workflows: { mine: [TWO, OTHER] } });
    expect((await shared()).textContent).toContain('khac');
    const view = await editor();
    expect(view.state.readOnly).toBe(true);
    expect(view.contentDOM.getAttribute('aria-readonly')).toBe('true');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.calls('workflow.save')[0]?.opened).toHaveLength(1);
  });

  it('có file workflow hỏng nên không biết chắc → nói vậy, cũng không cho gõ', async () => {
    await pointTo(FILE, { workflows: { ...LOOSE, userSkipped: [{ source: 'user', file: 'workflows/hong.yaml', reason: 'invalid', message: 'x' }] } });
    expect((await shared()).textContent).toContain('Chưa biết chắc');
    expect((await editor()).state.readOnly).toBe(true);
  });

  it('"Lưu thành file tên khác": tên đã có thì báo; tên mới thì chỉ dòng prompt_file đổi, chữ đi theo, sửa và lưu được, file kia giữ nguyên', async () => {
    const t = await pointTo(FILE, { workflows: { mine: [TWO, OTHER], files: { 'prompts/le.md': 'lẻ' } } });
    const box = within(await shared());
    const name = box.getByRole<HTMLInputElement>('textbox', { name: 'Tên file mới' });
    expect(name.value).toBe('prompts/co-san-2.md');
    const rename = () => t.user.click(box.getByRole('button', { name: 'Lưu thành file tên khác' }));
    for (const [value, message] of [['prompts/le.md', 'Đã có file tên này'], ['prompts/soat.md', 'Đã có file tên này'], ['../x.md', 'Tên file này không dùng được']] as const) {
      fireEvent.change(name, { target: { value } });
      await rename();
      await waitFor(() => expect(box.getByRole('alert').textContent).toContain(message));
    }
    fireEvent.change(name, { target: { value: 'prompts/của tôi.md' } });
    await rename();
    await waitFor(() => expect(tab(/của tôi\.md/).getAttribute('aria-selected')).toBe('true'));
    expect(document.activeElement).toBe(panel());
    expect(await text()).toBe('Có sẵn\n');
    await replace('Có sẵn', 'Bản riêng');
    await t.user.click(tab('Workflow'));
    expect(await text()).toBe(TWO.yaml.replace('prompts/sua.md', 'prompts/của tôi.md'));
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.fake.mine.files.text('prompts/của tôi.md')).toBe('Bản riêng\n');
    expect(t.fake.mine.text('khac')?.prompts[0]?.text).toBe('Có sẵn\n');
  });

  it('Lưu bị từ chối vì workflow khác vừa dùng file → mở tab, nêu tên workflow, giữ chữ đã sửa và mang được sang tên khác', async () => {
    const t = await pointTo();
    await opened();
    await replace('Có sẵn', 'Đã sửa');
    t.fake.mine.put('khac', OTHER);
    await t.user.click(tab('Workflow'));
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(saveError()).toContain(`workflow khác có thể đang dùng file ${FILE}`));
    await waitFor(async () => expect((await shared()).textContent).toContain('khac'));
    expect(await text()).toBe('Đã sửa\n');
    await t.user.click(button('Lưu thành file tên khác'));
    await waitFor(() => expect(tab(/co-san-2/).getAttribute('aria-selected')).toBe('true'));
    expect(saveError()).toBe('');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect([t.fake.mine.files.text('prompts/co-san-2.md'), t.fake.mine.files.text(FILE)]).toEqual(['Đã sửa\n', 'Có sẵn\n']);
  });
});

describe('File đã đổi trên đĩa sau khi mở', () => {
  async function refusedSave(now: string | undefined) {
    const t = await pointTo();
    await opened();
    await replace('Có sẵn', 'Của tôi');
    await t.user.click(tab('Workflow'));
    t.fake.mine.files.put(FILE, now);
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(saveError()).toContain(`file ${FILE} đã đổi trên đĩa`));
    expect(t.fake.mine.files.text(FILE)).toBe(now);
    return { ...t, box: within(await screen.findByRole('region', { name: 'File prompt đã đổi trên đĩa' })) };
  }

  it('Mở lại bản trên đĩa → chữ mới, chưa tính là đã gõ, lưu được', async () => {
    const t = await refusedSave('Mới hơn\n');
    await t.user.click(t.box.getByRole('button', { name: 'Mở lại bản trên đĩa' }));
    await waitFor(async () => expect(await text()).toBe('Mới hơn\n'));
    expect(document.activeElement).toBe(panel());
    expect(saveError()).toBe('');
    expect(tab(/co-san/).textContent).toBe('co-san.md');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
  });

  it('Giữ chữ của tôi → lấy hash mới, lần Lưu sau ghi đè; file đổi thêm lần nữa thì lại hỏi', async () => {
    const t = await refusedSave('Mới hơn\n');
    await t.user.click(t.box.getByRole('button', { name: 'Giữ chữ của tôi' }));
    await waitFor(() => expect(saveError()).toBe(''));
    expect(document.activeElement).toBe(panel());
    expect(await text()).toBe('Của tôi\n');
    t.fake.mine.files.put(FILE, 'Mới nữa\n');
    await t.user.click(button('Lưu'));
    const again = await screen.findByRole('region', { name: 'File prompt đã đổi trên đĩa' });
    await t.user.click(within(again).getByRole('button', { name: 'Giữ chữ của tôi' }));
    await waitFor(() => expect(saveError()).toBe(''));
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.fake.mine.files.text(FILE)).toBe('Của tôi\n');
  });

  it('file không còn → chữ ở lại dù chọn mở lại, Lưu tạo lại file', async () => {
    const t = await refusedSave(undefined);
    await t.user.click(t.box.getByRole('button', { name: 'Mở lại bản trên đĩa' }));
    await screen.findByText(/File này không còn trên đĩa/);
    expect(await text()).toBe('Của tôi\n');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.fake.mine.files.text(FILE)).toBe('Của tôi\n');
  });
});

describe('Lấy chữ từ file cũ', () => {
  it('đổi tên file ở dòng prompt_file → không tự chép; bấm nút thì chữ đã gõ sang file mới, file cũ hết phần đã sửa', async () => {
    const t = await openEditor();
    await editor();
    await t.user.click(tab('sua.md'));
    await replace('Prompt', 'Chữ quý');
    await t.user.click(tab('Workflow'));
    await replace('prompts/sua.md', 'prompts/moi.md');
    await t.user.click(tab(/moi\.md/));
    const take = await screen.findByRole('button', { name: 'Lấy chữ từ prompts/sua.md' });
    await t.user.click(take);
    expect(document.activeElement).toBe(panel());
    expect(await text()).toBe('Chữ quý của bước sua\n');
    await t.user.click(button('Lưu'));
    // Chữ đã sang file mới nên không phải hỏi bỏ phần đã sửa.
    await screen.findByText('Đã lưu.');
    expect(t.fake.mine.text('cua-toi')?.prompts.map((p) => p.text)).toEqual(['Prompt của bước soat\n', 'Chữ quý của bước sua\n']);
  });

  it('hai file không dùng cùng còn chữ → không đoán, không có nút', async () => {
    const t = await openEditor();
    await editor();
    await replace('prompts/sua.md', 'prompts/moi.md');
    await replace('prompts/soat.md', 'prompts/moi.md');
    await t.user.click(tab(/moi\.md/));
    await screen.findByRole('button', { name: 'Tạo file prompt' });
    expect(screen.queryByRole('button', { name: /Lấy chữ từ/ })).toBeNull();
  });
});

it('F05 R2b: đang sửa dở thì câu trạng thái nói về bản đã lưu; hoàn tác thì về câu cũ', async () => {
  const t = await openEditor();
  await editor();
  await screen.findByText('✓ Dùng được cho session mới.');
  await replace('Bản của tôi', 'Bản hai');
  await screen.findByText('✓ Bản đã lưu dùng được cho session mới.');
  await t.user.click(button('Hoàn tác'));
  await screen.findByText('✓ Dùng được cho session mới.');
  cleanup();
  await openEditor({ lng: 'ja', workflows: { mine: [{ ...TWO, trusted: false }] } });
  await editor();
  await replace('Bản của tôi', 'Bản hai');
  await screen.findByText(/ディスク上の版は、アプリで最後に保存または確認した内容と異なります/);
});

describe('opened-prompts', () => {
  const base = { ...TWO, hash: 'h' };
  it('đổi tên giữ kiểu ngoặc, đổi mọi dòng trỏ tới; tên YAML có thể hiểu khác thì để trong ngoặc', () => {
    const draft = { hash: 'h', prompts: [{ path: 'a.md', text: 'A' }], yaml: "x: { prompt_file: a.md }\nprompt_file: 'A.md' # a\n# prompt_file: a.md\n" };
    expect(withRenamed(draft, 'a.md', "b's.md")?.yaml).toBe("x: { prompt_file: \"b's.md\" }\nprompt_file: 'b''s.md' # a\n# prompt_file: a.md\n");
    expect(['1.5', 'null', 'a#b.md', 'p/a, b.md'].map((to) => withRenamed(draft, 'a.md', to)?.yaml.split('\n')[0])).toEqual(['1.5', 'null', 'a#b.md', 'p/a, b.md'].map((to) => `x: { prompt_file: "${to}" }`));
    expect(withRenamed(draft, 'khong-co.md', 'b.md')).toBeNull();
  });
  it('pruned không đụng bản nháp chưa mở file nào; file đã thuộc bản đã lưu thì hết là file mở riêng', () => {
    expect(pruned(base, null)).toBe(base);
    const own = { ...base, opened: [{ path: 'prompts/soat.md', text: 'x', hash: 'h', usedBy: [] }] };
    expect(pruned(own, base)).toMatchObject({ opened: undefined, prompts: TWO.prompts });
  });
  it('tên gợi ý tăng số tới khi chưa có; không chuyển chữ đè file đã có chữ', () => {
    expect([nextPath('a/b.md', []), nextPath('a/b-2.md', [{ key: 'a/b-2.md' }]), nextPath('a.b/c', [])]).toEqual(['a/b-2.md', 'a/b-3.md', 'a.b/c-2']);
    expect(withMovedText(base, null, 'prompts/soat.md', { key: 'prompts/sua.md', path: 'prompts/sua.md' })).toBeNull();
  });
});
