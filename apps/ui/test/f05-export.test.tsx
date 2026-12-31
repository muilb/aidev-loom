// @vitest-environment jsdom
// T-05-30: nút Xuất YAML (F05 AC-05-07).
import { WORKFLOW_CHANGED } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { FAKE_TEAM_IMPLEMENT } from '../src/screens/workflows/fake.ts';
import { button, editor, fail, openEditor, replace, stubEditorDom, TWO, type OpenOpts } from './f05-editor-fixture.tsx';

beforeAll(stubEditorDom);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pick = (dir: string | null) => vi.stubGlobal('aidev', { dialog: { pickFolder: vi.fn(async () => dir) } });
const result = () => document.querySelector('.wf-export')?.textContent ?? '';

describe('Xuất YAML', () => {
  it.each([
    ['built-in', { source: 'built-in', id: 'chat' }, {}, ['prompts/chat.md', 'chat.yaml']],
    ['project', { source: 'project', id: 'implement' }, { projectId: FAKE_PROJECT_IDS.webShop }, ['prompts/code.md', 'implement.yaml']],
    ['user', { source: 'user', id: 'cua-toi' }, {}, ['prompts/soat.md', 'prompts/sua.md', 'cua-toi.yaml']],
  ] as const)('AC-05-07: nguồn %s → gọi workflow.export với thư mục đã chọn, báo các file đã tạo', async (_n, chosen, extra, files) => {
    pick('D:\\Xuất ra');
    const t = await openEditor({ chosen, workflows: { mine: [TWO], project: () => [FAKE_TEAM_IMPLEMENT] } });
    await t.user.click(button('Xuất YAML'));
    await waitFor(() => expect(result()).toContain(`Đã tạo ${files.length} file trong D:\\Xuất ra`));
    for (const f of files) expect(result()).toContain(f);
    expect(result()).not.toContain('bản đã lưu');
    expect(document.querySelector('.wf-export')?.getAttribute('role')).toBe('status');
    expect(t.calls('workflow.export')).toEqual([{ ...chosen, ...extra, targetDir: 'D:\\Xuất ra' }]);
    expect(document.activeElement).toBe(button('Xuất YAML'));
  });

  it('AC-05-07: đang sửa dở → nút và kết quả nói rõ là bản đã lưu; bản nháp còn nguyên', async () => {
    pick('D:\\x');
    const t = await openEditor();
    await editor();
    await replace('Bản của tôi', 'Đang sửa');
    await t.user.click(button('Xuất YAML (bản đã lưu)'));
    await waitFor(() => expect(result()).toContain('Đây là bản đã lưu, chưa gồm phần bạn đang sửa.'));
    expect(button('Lưu').disabled).toBe(false);
  });

  it('bản nháp chưa lưu lần nào thì chưa có gì để xuất', async () => {
    const t = await openEditor({ chosen: { source: 'built-in', id: 'chat' } });
    await t.user.click(button('Nhân bản'));
    await screen.findByRole('article', { name: 'Chat (bản của tôi)' });
    expect(screen.queryByRole('button', { name: /Xuất YAML/ })).toBeNull();
  });

  it('huỷ hộp chọn thư mục → không gọi engine, không báo gì', async () => {
    pick(null);
    const t = await openEditor();
    await t.user.click(button('Xuất YAML'));
    await waitFor(() => expect(result()).toBe(''));
    expect(t.calls('workflow.export')).toEqual([]);
  });

  it('AC-05-07: xuất lại vào thư mục đã có file → nêu tên file, không ghi đè', async () => {
    pick('D:\\x');
    const t = await openEditor();
    await t.user.click(button('Xuất YAML'));
    await waitFor(() => expect(result()).toContain('Đã tạo'));
    await t.user.click(button('Xuất YAML'));
    await waitFor(() => expect(result()).toContain('thư mục này đã có file cùng tên'));
    expect(result()).toContain('prompts/soat.md');
    expect(result()).not.toContain('Đã tạo');
  });

  const over = (handler: () => never): OpenOpts['over'] => () => ({ 'workflow.export': handler });
  it.each([
    ['thư mục không dùng được', fail('unsupported'), 'Chọn một thư mục trên ổ đĩa của máy này.'],
    ['thiếu prompt', fail('validation_failed', { reason: 'prompts_mismatch', details: { missing: 'prompts/a\u202e.md' } }), 'không đọc được các file prompt này của workflow.prompts/a⟨U+202E⟩.md'],
    ['workflow vừa đổi', fail('conflict', { reason: WORKFLOW_CHANGED }), 'workflow vừa đổi'],
    ['file đã mất', fail('not_found'), 'không còn'],
    ['file đang hỏng', fail('validation_failed'), 'đang có lỗi'],
    ['lỗi khác', fail('internal'), 'Không xuất được (mã internal).'],
  ])('AC-05-07: %s → câu riêng', async (_n, handler, message) => {
    pick('D:\\x');
    const t = await openEditor({ over: over(handler) });
    await t.user.click(button('Xuất YAML'));
    await waitFor(() => expect(result()).toContain(message));
    expect(result()).not.toContain('câu của engine');
  });

  it('không có hộp chọn thư mục của máy → ô nhập đường dẫn; JA', async () => {
    const t = await openEditor({ lng: 'ja' });
    await t.user.click(button('YAML を書き出す'));
    expect(document.activeElement).toBe(screen.getByLabelText('書き出し先のフォルダー'));
    await t.user.keyboard('\\\\may-khac\\chung{Enter}');
    await waitFor(() => expect(result()).toContain('この PC のドライブにあるフォルダーを選んでください。'));
    await t.user.clear(screen.getByLabelText('書き出し先のフォルダー'));
    await t.user.keyboard('D:\\x{Enter}');
    await waitFor(() => expect(result()).toContain('3 件のファイルを作成しました。'));
  });

  it('đang xuất thì bấm nữa không gọi thêm; sang workflow khác thì câu trả lời muộn không hiện ở đó', async () => {
    pick('D:\\x');
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const t = await openEditor({ over: (real) => ({ 'workflow.export': async (i) => (await gate, real.handlers['workflow.export'](i)) }) });
    await t.user.click(button('Xuất YAML'));
    await waitFor(() => expect(result()).toBe('Đang xuất…'));
    await t.user.click(button('Xuất YAML'));
    expect(t.calls('workflow.export')).toHaveLength(1);
    await t.user.click(screen.getByRole('button', { name: /^Chat/ }));
    await screen.findByRole('article', { name: 'Chat' });
    release();
    await waitFor(() => expect(t.fake.folders.has('D:\\x')).toBe(true));
    expect(result()).toBe('');
  });
});
