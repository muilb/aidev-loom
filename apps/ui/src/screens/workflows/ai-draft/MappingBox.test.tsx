// @vitest-environment jsdom
// T-05-50: đối chiếu quy trình cũ với bản nháp ở màn xem nháp, và kết luận "không hợp" trong hội thoại (F05 R13; AC-05-24).
import { ApiFailure, apiError, type ApiOutput, type WorkflowMapRow } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { renderWithEngine } from '../../sessions/test-utils.tsx';
import { createFakeWorkflows } from '../fake.ts';
import { WorkflowDraftContext } from './draft-context.ts';
import { DraftReview } from './DraftReview.tsx';
import type { AiDraft } from './useDraftReview.ts';
import { WorkflowBlockRow } from './WorkflowBlockRow.tsx';

afterEach(cleanup);

const PROJECT = '01J00000000000000000000PRJ';
const PATH = '.claude/commands/ship.md';
const YAML = `schema: aidev/workflow@1\nid: phat-hanh\ntitle: Phát hành\nsteps:\n  - id: kiem\n    uses: check\n    with: { checks: [unit] }\n  - id: gui\n    uses: input\n    with: { prompt: "Gửi mail xong thì bấm tiếp." }\n`;
const row = (heading: string, to: string[], more: Partial<WorkflowMapRow> = {}): WorkflowMapRow => ({ from: heading, source: { path: PATH, heading }, to, note: '', ...more });
const outline: ApiOutput<'workflow.repoOutline'> = {
  configSha: 'c'.repeat(40), missing: [], hooks: [],
  files: [{ path: PATH, kind: 'command', name: 'ship', bytes: 900, uses: [], moreHeadings: 0, moreUses: 0, headings: [[1, 'Phát hành'], [2, 'Chạy test'], [2, 'Gửi mail'], [2, 'Dọn nhánh']].map(([level, text], i) => ({ level: Number(level), text: String(text), line: i + 1 })) }],
};

function setup(mapping: AiDraft['mapping'], { lng = 'vi' as 'vi' | 'ja', read = (_paths: readonly string[]): typeof outline => outline } = {}) {
  const engine = createFakeEngine({ handlers: { ...createFakeWorkflows().handlers, 'workflow.repoOutline': ({ paths }) => read(paths) } });
  const onFix = vi.fn(() => Promise.resolve());
  const draft: AiDraft = { yaml: YAML, prompts: [], missing: [], reasons: new Map(), mapping };
  renderWithEngine(<DraftReview projectId={PROJECT} sessionId="01J00000000000000000000SES" draft={draft} opened={{ opening: false, error: null, open: vi.fn(), accept: vi.fn() }} canSend onFix={onFix} onClose={vi.fn()} />, { engine, lng });
  return { onFix, asked: () => engine.calls.filter((c) => c.name === 'workflow.repoOutline').map((c) => c.input) };
}
const box = (name = 'So với quy trình cũ') => screen.findByRole('region', { name });

it('AC-05-24: bảng thiếu một bước của YAML và ghi "hợp" khi còn bước tự làm → báo từng chỗ sai, gửi cho AI được', async () => {
  const { onFix, asked } = setup({ map: [row('Chạy test', ['kiem']), row('Dọn nhánh', [], { manual: true })], fit: 'full' });
  const errors = await screen.findByRole('region', { name: 'Bản nháp có 2 lỗi' });
  const lines = within(errors).getAllByRole('listitem').map((l) => l.textContent);
  expect(lines).toEqual([
    'Bước gui không có trong bảng đối chiếu và không ghi là thêm mới.', 'Dòng 2 của bảng đối chiếu là bước app chưa làm được, nên không thể kết luận app làm được hết.',
  ]);
  fireEvent.click(within(errors).getByRole('button', { name: 'Nhờ AI sửa lỗi' }));
  await waitFor(() => expect(onFix).toHaveBeenCalledWith(lines));
  expect(asked()).toEqual([{ projectId: PROJECT, paths: [PATH] }]);
});

it('AC-05-24: tiêu đề không dòng nào nhắc tới → "Chưa dùng tới", kèm số dòng; bảng đúng thì không báo lỗi', async () => {
  setup({ map: [row('Chạy test', ['kiem']), row('Gửi mail', ['gui'], { manual: true, note: 'app không gửi mail' })], fit: 'partial' });
  const unused = within(await screen.findByRole('region', { name: 'Chưa dùng tới' }));
  expect(unused.getAllByRole('listitem').map((l) => l.textContent)).toEqual([`${PATH}, dòng 4: Dọn nhánh`]);
  const table = within(await box());
  expect(table.getByText('Còn bước app chưa làm được, bạn phải tự làm.')).toBeTruthy();
  expect(table.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
    ['1', `Chạy test${PATH} › Chạy test`, 'kiem', ''], ['2', `Gửi mail${PATH} › Gửi mail`, 'guiBạn tự làm', 'app không gửi mail'],
  ]);
  expect(screen.queryByRole('region', { name: /^Bản nháp có/ })).toBeNull();
});

it('tên file có `&`: chép đúng tên thật, kể cả tên chứa sẵn `&amp;`, hay chép chữ app đã thoát thì đều là file đó, và hiện tên thật', async () => {
  const real = ['docs/a & b.md', 'docs/x&amp;y.md'];
  const file = (path: string) => ({ path, kind: 'doc' as const, bytes: 9, uses: [], moreHeadings: 0, moreUses: 0, headings: [{ level: 1, text: 'Mục', line: 1 }] });
  const at = (path: string, to: string[]): WorkflowMapRow => ({ from: 'x', source: { path, heading: 'Mục' }, to, note: '' });
  const { asked } = setup({ map: [at('docs/a &amp; b.md', ['kiem']), at('docs/x&amp;y.md', ['gui'])], fit: 'full' }, { read: (paths) => ({ ...outline, files: real.filter((p) => paths.includes(p)).map(file), missing: paths.filter((p) => !real.includes(p)) }) });
  const table = within(await box());
  await table.findByText('docs/a & b.md › Mục');
  table.getByText('docs/x&amp;y.md › Mục');
  expect(screen.queryByRole('region', { name: /^Bản nháp có|^Chưa dùng tới/ })).toBeNull();
  expect(asked().map((i) => (i as { paths: string[] }).paths)).toEqual([['docs/a &amp; b.md', 'docs/x&amp;y.md'], ['docs/a & b.md']]);
});

it('tìm lại bằng tên đã đổi ngược: chưa xong thì chưa báo gì, lỗi thì nói chưa kiểm được, thử lại chỉ đọc lại lần đó', async () => {
  const real = 'docs/a & b.md';
  const steps: ((go: 'fail' | 'ok') => void)[] = [];
  const found = { ...outline, files: outline.files.map((f) => ({ ...f, path: real })) };
  const { asked } = setup({ map: [{ from: 'x', source: { path: 'docs/a &amp; b.md', heading: 'Bịa ra' }, to: ['kiem', 'gui'], note: '' }], fit: 'full' }, {
    read: (paths) => paths.includes(real)
      ? (new Promise((ok, fail) => steps.push((go) => (go === 'ok' ? ok(found) : fail(new ApiFailure(apiError('internal', 'x')))))) as never)
      : { ...outline, files: [], missing: [...paths] },
  });
  await waitFor(() => expect(steps).toHaveLength(1));
  await box();
  const quiet = () => [screen.queryByRole('region', { name: /^Bản nháp có/ }), screen.queryByRole('region', { name: 'Chưa dùng tới' })];
  expect([...quiet(), screen.queryByText(/Chưa đọc được quy trình cũ/)]).toEqual([null, null, null]);
  steps[0]?.('fail');
  await screen.findByText(/Chưa đọc được quy trình cũ trong repo/);
  expect(quiet()).toEqual([null, null]);
  fireEvent.click(within(await box()).getByRole('button', { name: 'Thử lại' }));
  await waitFor(() => expect(steps).toHaveLength(2));
  steps[1]?.('ok');
  await screen.findByText(`Dòng 1 của bảng đối chiếu ghi mục "Bịa ra" không có trong ${real}.`);
  expect(asked().map((i) => (i as { paths: string[] }).paths)).toEqual([['docs/a &amp; b.md'], [real], [real]]);
});

it('không đọc được mục lục → nói chưa kiểm được, bảng vẫn hiện, không báo sai oan; thử lại thì kiểm', async () => {
  let broken = true;
  setup({ map: [row('Chạy test', ['kiem', 'gui']), row('Bịa ra', [])], fit: 'partial' }, { read: () => { if (broken) throw new ApiFailure(apiError('internal', 'x')); return outline; } });
  await screen.findByText(/Chưa đọc được quy trình cũ trong repo/);
  expect(screen.queryByRole('region', { name: /^Bản nháp có/ })).toBeNull();
  expect(within(await box()).getAllByRole('row')).toHaveLength(3);
  broken = false;
  fireEvent.click(within(await box()).getByRole('button', { name: 'Thử lại' }));
  await screen.findByText(`Dòng 2 của bảng đối chiếu ghi mục "Bịa ra" không có trong ${PATH}.`);
});

it('quy trình dán vào chat → hiện bảng, không đọc repo, không đòi kết luận; không có quy trình cũ → không có phần này', async () => {
  const { asked } = setup({ map: [{ from: 'Chạy test', to: ['kiem'], note: '' }] }, { lng: 'ja' });
  await box('元の手順との対応');
  expect([asked(), screen.queryByText('まだ使っていない部分')]).toEqual([[], null]);
  cleanup();
  setup({ map: [] });
  await screen.findByRole('region', { name: 'Workflow này được phép' });
  expect(screen.queryByRole('region', { name: 'So với quy trình cũ' })).toBeNull();
});

it('AC-05-24: kết luận "không hợp" → hội thoại hiện lý do, không có nút mở bản nháp; ký tự ẩn hiện thành mã', () => {
  renderWithEngine(
    <WorkflowDraftContext value={{ canSend: true, answering: false, ask: vi.fn(), open: vi.fn() }}>
      <WorkflowBlockRow read={{ state: 'unfit', reason: 'Đây là checklist\u202e hằng tháng.' }} latest at={{ stepRunId: PROJECT, turn: 1 }} />
    </WorkflowDraftContext>,
    { engine: createFakeEngine() },
  );
  expect(screen.getByText('AI cho rằng quy trình này không hợp để làm thành workflow:')).toBeTruthy();
  expect(screen.getByText('Đây là checklist⟨U+202E⟩ hằng tháng.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
