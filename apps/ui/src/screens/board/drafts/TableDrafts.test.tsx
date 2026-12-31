// @vitest-environment jsdom
// Dán bảng, mở file, ghép cột rồi sang màn thẻ nháp (F17 R47, R48, AC-17-59, AC-17-60; T-17-93).
import { TABLE_LIMITS } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXCEL_VI, SJIS_CSV } from '../../../../../../packages/contracts/test/board/table-samples.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { renderWithEngine } from '../../sessions/test-utils.tsx';
import { MAX_FILE_BYTES } from './table-model.ts';
import { TableDrafts } from './TableDrafts.tsx';

afterEach(cleanup);

const MEMBERS = [{ id: '01J000000000000000000000AN', name: 'Lan' }];
function view(lng: 'vi' | 'ja' = 'vi') {
  const engine = createFakeEngine();
  engine.handle('workflow.list', () => ({ items: [] }));
  const onClose = vi.fn();
  renderWithEngine(<TableDrafts projectId="01J00000000000000000000PRJ" members={MEMBERS} onClose={onClose} />, { engine, lng });
  return { engine, onClose };
}
const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const paste = (text: string, [label, next]: [string, string] = ['Bảng', 'Tiếp tục']) => {
  change(screen.getByLabelText(label), text);
  click(next);
};
const openFile = (bytes: Uint8Array | string, label = 'Mở file CSV hoặc Markdown') =>
  fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { files: [new File([bytes as BlobPart], 'viec.csv')] } });
const select = (name: string | RegExp) => screen.getByRole<HTMLSelectElement>('combobox', { name });

describe('dán bảng và ghép cột (T-17-93)', () => {
  it('AC-17-59: 30 dòng từ Excel thành 29 thẻ nháp, phần bỏ lại và chưa dùng đều hiện ra', async () => {
    view();
    paste(EXCEL_VI);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Ghép cột vào thẻ' }));
    expect(select('Việc').value).toBe('title');
    // Ví dụ dưới mỗi cột, lấy từ dòng đầu tiên.
    expect(select('Mô tả').closest('li')?.textContent).toContain('Mô tả 1');
    expect(screen.getByRole('region', { name: 'Dòng không thành thẻ' }).textContent).toContain('Dòng 11, giống tiêu đề nhóm: Phần đăng nhập');
    const unused = within(screen.getByRole('region', { name: 'Cột chưa dùng tới' }));
    fireEvent.click(unused.getByRole('button', { name: 'Thêm vào yêu cầu: Hạn' }));
    expect(select('Hạn').value).toBe('append');
    expect(unused.queryByText('Hạn')).toBeNull();
    click('Xem 29 thẻ nháp');
    await screen.findByRole('heading', { name: '29 thẻ nháp' });
    const second = screen.getAllByRole('checkbox')[1]?.closest('li') as HTMLElement;
    expect(second.textContent).toContain('Cỡ để trống vì trong bảng ghi: 3 ngày');
    expect(second.textContent).toContain('Hạn: 2/1');
    expect(second.textContent).toContain('Từ dòng 3 của bảng');
    click('Quay lại ghép cột');
    expect(select('Hạn').value).toBe('append');
  });

  it('R48: chuỗi giống khoá trong tên người và tên file bị che (T-17-93)', async () => {
    view();
    const key = `ghp_${'a1B2'.repeat(9)}`;
    fireEvent.change(screen.getByLabelText('Mở file CSV hoặc Markdown', { selector: 'input' }), { target: { files: [new File([`Việc,Người phụ trách\nA,${key}\n`], `${key}.csv`)] } });
    expect(await screen.findByText(/^File: /)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Những người này là ai?' })).toBeTruthy();
    expect(document.body.textContent).not.toContain(key);
  });

  it('AC-17-59: file CSV Shift-JIS đọc đúng chữ; đổi bảng mã thì báo và đổi lại được', async () => {
    view();
    openFile(SJIS_CSV);
    expect(await screen.findByText('File: viec.csv')).toBeTruthy();
    expect(select('Bảng mã').value).toBe('shift_jis');
    expect(select('件名').value).toBe('title');
    change(select('Bảng mã'), 'utf-8');
    expect(screen.getByText(/^Có ký tự không đọc được/)).toBeTruthy();
    change(select('Bảng mã'), 'shift_jis');
    expect(select('件名').value).toBe('title');
  });

  it('AC-17-60: "Tanaka" ở 5 dòng hỏi đúng một lần, cả 5 thẻ có người đã chọn', async () => {
    view();
    paste(`Việc\tNgười phụ trách\n${[1, 2, 3, 4, 5].map((n) => `V${n}\tTanaka`).join('\n')}`);
    const view5 = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Xem 5 thẻ nháp' });
    expect(view5().disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Còn 1 tên chưa trả lời.');
    change(select('Tanaka (5 thẻ)'), MEMBERS[0]?.id ?? '');
    fireEvent.click(view5());
    await screen.findByRole('heading', { name: '5 thẻ nháp' });
    expect(screen.getAllByText(new RegExp(`Người phụ trách: ${MEMBERS[0]?.id}`))).toHaveLength(5);
  });

  it('F17 R44: chữ đã sửa ở thẻ còn khi quay lại; ghép cột khác thì lấy chữ mới trong bảng', async () => {
    view();
    paste('Việc\tMô tả\tGhi chú\nA\tx\ty\nB\tx\ty');
    const open = async () => (click('Xem 2 thẻ nháp'), screen.findByRole('heading', { name: '2 thẻ nháp' }));
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: 'Sửa' })[0] as HTMLElement);
    change(screen.getByLabelText('Yêu cầu'), 'đã sửa');
    click('Quay lại ghép cột');
    await open();
    expect(screen.getByText('đã sửa')).toBeTruthy();
    click('Quay lại ghép cột');
    change(select('Ghi chú'), 'request');
    expect(select('Mô tả').value).toBe('');
    await open();
    expect(screen.queryByText('đã sửa')).toBeNull();
  });

  it('F17 R47: chọn lại cách đọc và dòng tên cột', async () => {
    view();
    paste('Danh sách tuần này;;\nViệc;Mô tả;Cỡ\nA;x;S');
    expect(select('Dòng tên cột').value).toBe('2');
    change(select('Dòng tên cột'), '');
    expect(select('Cột 1').value).toBe('');
    expect(screen.getByRole('status').textContent).toBe('Chọn một cột làm tiêu đề.');
    change(select('Cách đọc'), 'comma');
    expect(select('Cách đọc').value).toBe('comma');
  });

  it('F17 R48: lấy lại hàng giống tiêu đề nhóm; đổi bảng khác thì chữ đã dán còn nguyên', async () => {
    const { onClose } = view();
    const text = 'Việc\tMô tả\tCỡ\nA\tx\tS\nB\t\t\nC\ty\tM';
    paste(text);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vẫn lấy dòng 3' }));
    expect(screen.getByRole('button', { name: 'Xem 3 thẻ nháp' })).toBeTruthy();
    click('Đổi bảng khác');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Bảng').value.replaceAll('\r', '')).toBe(text);
    click('Tiếp tục');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Vẫn lấy dòng 3' }).checked).toBe(true);
    click('Đổi bảng khác');
    click('Quay lại bảng');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('F17 R44: chuỗi giống khoá bí mật không hiện nguyên ở bước ghép cột', async () => {
    view();
    const key = `ghp_${'a1B2'.repeat(9)}`;
    paste(`Việc\tMô tả\tCỡ\nA\t${key}\tS\nB\tx\tM\n${key}\t\t`);
    expect(document.querySelector('.dr-view')?.textContent).not.toContain(key);
  });
});

/** Hàm ở contracts chỉ trả mã; mỗi mã một câu ở cả hai ngôn ngữ. */
const PASTE: Record<'vi' | 'ja', [string, string]> = { vi: ['Bảng', 'Tiếp tục'], ja: ['表', '次へ'] };
const big = (n: number) => `Việc\tCỡ\n${'A\tS\n'.repeat(n)}`;
describe.each(['vi', 'ja'] as const)('câu cho từng mã, %s (T-17-93)', (lng) => {
  const of = <T,>(both: { vi: T; ja: T }) => both[lng];
  it.each([
    ['above_header', 'Tuần này\t\nViệc\tCỡ\nA\tS', { vi: 'Dòng 1, nằm trên dòng tên cột: Tuần này', ja: '1 行目、列名の行より上: Tuần này' }],
    ['group', 'Việc\tMô tả\tCỡ\nA\tx\tS\nN\t\t\nB\ty\tM', { vi: 'Dòng 3, giống tiêu đề nhóm: N', ja: '3 行目、グループの見出しと判断: N' }],
    ['no_title', 'Việc\tCỡ\nA\tS\n\tM', { vi: 'Dòng 3, không có tiêu đề: M', ja: '3 行目、タイトルなし: M' }],
    ['outside', '- A\n\nHết.', { vi: 'Dòng 3, nằm ngoài bảng hoặc danh sách: Hết.', ja: '3 行目、表やリストの外: Hết.' }],
  ] as const)('hàng bị bỏ: %s', async (_reason, text, line) => {
    view(lng);
    paste(text, PASTE[lng]);
    expect(screen.getByRole('region', { name: of({ vi: 'Dòng không thành thẻ', ja: 'タスクにならない行' }) }).textContent).toContain(of(line));
  });

  it.each([
    ['chars', 'x'.repeat(TABLE_LIMITS.chars + 1), { vi: /^Bảng dài quá 2\.000\.000 ký tự/, ja: /^表が 2,000,000 文字/ }],
    ['columns', Array(TABLE_LIMITS.columns + 1).fill('x').join('\t'), { vi: /^Bảng có hơn 200 cột/, ja: /^200 列を超えて/ }],
    ['no_title', 'Mô tả\tCỡ\nx\tS', { vi: 'Chọn một cột làm tiêu đề.', ja: 'タイトルにする列を選んでください。' }],
    ['too_many', big(201), { vi: /^Có 201 thẻ, tối đa 200 thẻ/, ja: /^201 件あります。一度に追加できるのは 200 件/ }],
    ['empty', 'Việc\tCỡ', { vi: /^Không thấy hàng nào/, ja: /^タスクになる行がありません/ }],
    ['names', 'Việc\tNgười làm\nA\tMai', { vi: 'Còn 1 tên chưa trả lời.', ja: '未回答の名前が 1 件あります。' }],
  ] as const)('chưa xem thẻ được: %s', async (_reason, text, line) => {
    view(lng);
    paste(text, PASTE[lng]);
    expect(screen.getByRole('status').textContent).toMatch(of(line as { vi: RegExp | string; ja: RegExp | string }));
  });

  it.each([
    ['utf16', Uint8Array.of(0xff, 0xfe, 0x41, 0), { vi: /^App không đọc được file này/, ja: /^このファイルは読み込めません/ }],
    ['not_text', Uint8Array.of(0x50, 0x4b, 3, 4, 0), { vi: /^Đây không phải file chữ/, ja: /^テキストファイルではありません/ }],
    ['too_big', new Uint8Array(MAX_FILE_BYTES + 1), { vi: /^File quá lớn/, ja: /^ファイルが大きすぎます/ }],
  ] as const)('file không đọc được: %s', async (_reason, bytes, line) => {
    view(lng);
    openFile(bytes, of({ vi: 'Mở file CSV hoặc Markdown', ja: 'CSV または Markdown ファイルを開く' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(of(line)));
  });

  it('file mất sau khi chọn thì báo, không treo', async () => {
    view(lng);
    const file = Object.assign(new File(['x'], 'a.csv'), { arrayBuffer: () => Promise.reject(new Error('gone')) });
    fireEvent.change(document.querySelector('input[type=file]') as HTMLElement, { target: { files: [file] } });
    expect((await screen.findByRole('alert')).textContent).toMatch(of({ vi: /^Không đọc được file/, ja: /^ファイルを読み込めませんでした/ }));
  });
});
