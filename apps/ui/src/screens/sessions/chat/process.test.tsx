// @vitest-environment jsdom
// Chọn quy trình có sẵn cho "Soạn workflow" bằng `@` trong ô chat (F05 R13, AC-05-24; T-05-50).
import { type ApiInput, type RepoSource, splitDraftMessage, workflowJsonSchemas } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { FAKE_CHECKS } from '../../projects/fake-checks.ts';
import { fakeProject } from '../../projects/fake.ts';
import { fakeProjectConfig } from '../../projects/fake-config.ts';
import { createFakeSettings } from '../../settings/fake.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';
import { matching } from './process.ts';
import { namedIn } from './process-names.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const src = (path: string, kind: RepoSource['kind'] = 'doc', name?: string): RepoSource => ({ path, kind, bytes: 10, ...(name === undefined ? {} : { name }) });
const RELEASE = '.claude/commands/release.md';
const SOURCES = [src(RELEASE, 'command', 'release'), src('.claude/skills/review/SKILL.md', 'skill', 'review'), src('docs/quy-trinh.md'), src('README.md')];

async function setup() {
  const engine = createFakeEngine();
  const s = fakeSession({ chat: true, state: 'waiting', waitingFor: 'input', projectId: fakeId(77) });
  let repo = SOURCES;
  let disk = ['docs/nhap.md'];
  let ready: Promise<void> | undefined;
  engine.handle('session.get', () => s);
  engine.handle('project.files', ({ prefix }) => ({ items: [...SOURCES.map((f) => f.path), 'src/release.ts', ...disk].filter((p) => p.toLowerCase().includes((prefix ?? '').toLowerCase())).map((path) => ({ path, kind: 'file' as const })) }));
  engine.handle('workflow.repoSources', async () => (await ready, { configSha: 'c'.repeat(40), files: repo, left: 0 }));
  engine.handle('projects.list', () => ({ items: [{ project: fakeProject({ id: fakeId(77), name: 'web-shop', path: 'D:\\repos\\web shop' }), running: 0, waiting: 0 }] }));
  engine.handle('workflow.repoOutline', ({ paths }: ApiInput<'workflow.repoOutline'>) => ({
    configSha: 'c'.repeat(40),
    hooks: [],
    missing: paths.filter((p) => !repo.some((f) => f.path === p)),
    files: repo.filter((f) => paths.includes(f.path)).map((f) => ({ ...f, headings: [{ level: 2, text: `Mục của ${f.path}`, line: 3 }], uses: [], moreHeadings: 0, moreUses: 0 })),
  }));
  engine.handle('workflow.list', () => ({ items: [] }));
  engine.handle('workflow.schema', () => workflowJsonSchemas());
  engine.handle('settings.get', createFakeSettings().handlers['settings.get']);
  engine.handle('project.checks', () => FAKE_CHECKS);
  engine.handle('project.config', () => fakeProjectConfig());
  engine.handle('roles.list', () => ({ items: [], errors: [] }));
  engine.handle('input.submit', () => ({ session: s }));
  registerFakeTranscript(engine, new Map());
  const { queryClient } = renderWithEngine(<ChatPane sessionId={s.id} />, { engine });
  const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Tin nhắn' });
  const calls = (name: string) => engine.calls.filter((c) => c.name === name);
  return {
    box, calls,
    user: userEvent.setup(),
    reread: () => act(() => queryClient.refetchQueries({ queryKey: ['workflow.repoSources'] })),
    /** Giữ danh sách file chưa về; gọi hàm trả ra để danh sách về. */
    hold: () => {
      let go: () => void = () => undefined;
      ready = new Promise((r) => (go = r));
      return () => go();
    },
    setRepo: (files: RepoSource[]) => (repo = files),
    /** File có trên máy mà chưa commit. */
    setDisk: (files: string[]) => (disk = files),
    draft: () => screen.getByRole('button', { name: 'Soạn workflow' }),
    sent: () => calls('input.submit').map((c) => splitDraftMessage((c.input as { text: string }).text)),
  };
}
/** Những file trong phần "Existing process" của tin. */
const processPart = (attachment = '') => SOURCES.map((f) => f.path).filter((p) => attachment.split('Existing process (')[1]?.includes(p));
const options = () => within(screen.getByRole('listbox', { name: 'Gợi ý file' })).getAllByRole('option').map((o) => o.textContent);

describe('file mà câu nhắc tới', () => {
  const named = (text: string, ...paths: string[]) => namedIn(text, paths.length ? paths : SOURCES.map((f) => f.path), 'D:\\repos\\web shop');

  it.each([
    ['theo thứ tự trong câu', 'docs/quy-trinh.md rồi .claude/commands/release.md', ['docs/quy-trinh.md', RELEASE]],
    ['sát dấu câu', 'dựa vào (docs/quy-trinh.md), `README.md`.', ['docs/quy-trinh.md', 'README.md']],
    ['cuối câu có dấu chấm', 'theo docs/quy-trinh.md.', ['docs/quy-trinh.md']],
    ['chữ Nhật viết liền', 'docs/quy-trinh.mdを使って', ['docs/quy-trinh.md']],
    ['nhắc hai lần', 'README.md và README.md', ['README.md']],
    ['là đuôi của đường dẫn khác', 'xem apps/README.md', []],
    ['là đầu của đường dẫn khác', 'xem README.md.bak và README.mdx', []],
    ['dấu \\', 'theo docs\\quy-trinh.md', ['docs/quy-trinh.md']],
    ['có ./ ở đầu', 'theo ./docs/quy-trinh.md và .\\README.md', ['docs/quy-trinh.md', 'README.md']],
    ['đầy đủ từ ổ đĩa', 'theo "d:\\repos\\web shop\\docs\\quy-trinh.md"', ['docs/quy-trinh.md']],
    ['thuộc thư mục khác', 'xem ../README.md, E:\\khac\\README.md, D:\\repos\\web shop 2\\README.md', []],
    ['lần đầu thuộc file khác, lần sau đúng', 'apps/README.md, README.md', ['README.md']],
  ])('%s', (_, text, want) => expect(named(text)).toEqual(want));

  it('tên có dấu cách chứa tên khác → chỉ nhận tên dài; nhắc riêng tên ngắn thì nhận cả hai', () => {
    expect(named('theo docs/a b.md', 'b.md', 'docs/a b.md')).toEqual(['docs/a b.md']);
    expect(named('theo docs/a b.md và b.md', 'b.md', 'docs/a b.md')).toEqual(['docs/a b.md', 'b.md']);
  });

  it('gợi ý: khớp theo tên hoặc đường dẫn, không phân biệt hoa thường, không kể tài liệu', () => {
    expect([matching('REL', SOURCES), matching('.claude/s', SOURCES), matching('docs', SOURCES)].map((l) => l.map((f) => f.path))).toEqual([[RELEASE], ['.claude/skills/review/SKILL.md'], []]);
  });
});

describe('gõ @ rồi "Soạn workflow" (T-05-50)', () => {
  it('AC-05-24: lệnh đứng trước file thường và không lặp; chọn → báo file sẽ dùng; gửi kèm mục lục của đúng file đó', async () => {
    const { user, box, draft, sent, calls } = await setup();
    await user.type(box, 'chuyển @release');
    await waitFor(() => expect(options()).toEqual([`Lệnh /release ${RELEASE}`, 'src/release.ts']));
    await user.keyboard('{Enter}');
    expect(box.value).toBe(`chuyển ${RELEASE} `);
    expect(await screen.findByText(`"Soạn workflow" sẽ dựa vào: ${RELEASE}`)).toBeTruthy();
    await user.click(draft());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(calls('workflow.repoOutline').map((c) => (c.input as { paths: string[] }).paths)).toEqual([[RELEASE]]);
    expect(processPart(sent()[0]?.attachment)).toEqual([RELEASE]);
    expect(screen.queryByText(/sẽ dựa vào/)).toBeNull();
  });

  it('dán đường dẫn rồi bấm ngay, danh sách chưa về → đợi danh sách rồi gửi kèm file', async () => {
    const { user, box, draft, sent, hold } = await setup();
    const release = hold();
    await user.click(box);
    await user.paste('theo docs/quy-trinh.md');
    await user.click(draft());
    expect(sent()).toEqual([]);
    release();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(processPart(sent()[0]?.attachment)).toEqual(['docs/quy-trinh.md']);
  });

  it('file đã hiện mà nay không còn trong repo → không gửi, nói rõ, chữ về lại ô nhập', async () => {
    const { user, box, draft, sent, setRepo } = await setup();
    await user.click(box);
    await user.paste(`theo ${RELEASE}`);
    await screen.findByText(/sẽ dựa vào/);
    setRepo(SOURCES.slice(1));
    await user.click(draft());
    expect((await screen.findByRole('alert')).textContent).toBe(`Chưa gửi gì: ${RELEASE} không còn trong repo. Hãy sửa lại câu rồi gửi lại.`);
    expect([box.value, sent()]).toEqual([`theo ${RELEASE}`, []]);
  });

  it('bấm lại mà không sửa câu → vẫn không gửi; bỏ file khỏi câu → gửi được', async () => {
    const { user, box, draft, sent, setRepo, calls } = await setup();
    await user.click(box);
    await user.paste(`theo ${RELEASE} và README.md`);
    await screen.findByText(/sẽ dựa vào/);
    setRepo(SOURCES.slice(1));
    for (const n of [1, 2, 3]) {
      await user.click(draft());
      await waitFor(() => expect(calls('workflow.repoOutline')).toHaveLength(n));
      expect((await screen.findByRole('alert')).textContent).toContain(RELEASE);
      expect(await screen.findByText(`"Soạn workflow" chưa dùng được: ${RELEASE}. App chỉ dùng file .md đã commit vào branch base.`)).toBeTruthy();
      expect(screen.getByText('"Soạn workflow" sẽ dựa vào: README.md')).toBeTruthy();
    }
    expect(sent()).toEqual([]);
    await user.clear(box);
    await user.paste('theo README.md');
    await user.click(draft());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(processPart(sent()[0]?.attachment)).toEqual(['README.md']);
  });

  it('danh sách tự đọc lại và mất file trước khi bấm → vẫn không gửi', async () => {
    const { user, box, draft, sent, setRepo, reread } = await setup();
    await user.click(box);
    await user.paste(`theo ${RELEASE}`);
    await screen.findByText(/sẽ dựa vào/);
    setRepo(SOURCES.slice(1));
    await reread();
    await screen.findByText(/chưa dùng được/);
    expect(screen.queryByText(/sẽ dựa vào/)).toBeNull();
    await user.click(draft());
    expect((await screen.findByRole('alert')).textContent).toContain(RELEASE);
    expect(sent()).toEqual([]);
  });

  it('chọn bằng @ một file .md chưa commit → nói chưa dùng được; gửi không kèm file đó', async () => {
    const { user, box, draft, sent } = await setup();
    await user.type(box, 'theo @nhap');
    await waitFor(() => expect(options()).toEqual(['docs/nhap.md']));
    await user.keyboard('{Enter}');
    expect(await screen.findByText('"Soạn workflow" chưa dùng được: docs/nhap.md. App chỉ dùng file .md đã commit vào branch base.')).toBeTruthy();
    await user.click(draft());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.attachment ?? '').not.toContain('docs/nhap.md');
    expect(screen.queryByText(/chưa dùng được/)).toBeNull();
  });

  it.each([
    ['dán', 'theo docs/nhap.md', 'docs/nhap.md'],
    ['dán, sai hoa thường', 'theo "Docs\\Nhap.md".', 'docs/nhap.md'],
    ['dán, chữ Nhật viết liền', '次のdocs/nhap.mdを使って', 'docs/nhap.md'],
    ['dán, tên có dấu', 'theo tài-liệu/nháp.md', 'tài-liệu/nháp.md'],
  ])('T-05-68: %s đường dẫn của file chưa commit → nói chưa dùng được; gửi không kèm file đó', async (_, text, path) => {
    const { user, box, draft, sent, setDisk } = await setup();
    setDisk(['docs/nhap.md', 'tài-liệu/nháp.md']);
    await user.click(box);
    await user.paste(text);
    expect(await screen.findByText(`"Soạn workflow" chưa dùng được: ${path}. App chỉ dùng file .md đã commit vào branch base.`)).toBeTruthy();
    await user.click(draft());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(processPart(sent()[0]?.attachment)).toEqual([]);
  });

  it('T-05-68: file sắp tạo, file là đuôi của đường dẫn khác, file không bao giờ là nguồn → không báo', async () => {
    const { user, box, calls, setDisk } = await setup();
    setDisk(['docs/nhap.md', 'docs/nhap.md.bak', '.claude/agents/tim.md']);
    await user.click(box);
    await user.paste('viết docs/moi.md, xem apps/docs/nhap.md và .claude/agents/tim.md, theo README.md');
    await screen.findByText('"Soạn workflow" sẽ dựa vào: README.md');
    await waitFor(() => expect(calls('project.files').map((c) => (c.input as { prefix: string }).prefix)).toEqual(['docs/moi.md', 'apps/docs/nhap.md']));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(screen.queryByText(/chưa dùng được/)).toBeNull();
  });

  it('T-05-68: viết sai hoa thường → nêu tên đúng trong repo và không coi là sẽ dùng; sửa lại thì dùng', async () => {
    const { user, box, draft, sent } = await setup();
    await user.click(box);
    await user.paste('theo Docs/Quy-Trinh.md và README.md, readme.md');
    expect(await screen.findByText('Viết sai chữ hoa, chữ thường nên "Soạn workflow" chưa dùng được. Tên đúng trong repo: docs/quy-trinh.md')).toBeTruthy();
    expect(screen.getByText('"Soạn workflow" sẽ dựa vào: README.md')).toBeTruthy();
    expect(screen.queryByText(/đã commit vào branch base/)).toBeNull();
    await user.clear(box);
    await user.paste('theo docs/quy-trinh.md');
    expect(await screen.findByText('"Soạn workflow" sẽ dựa vào: docs/quy-trinh.md')).toBeTruthy();
    expect(screen.queryByText(/Viết sai/)).toBeNull();
    await user.click(draft());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(processPart(sent()[0]?.attachment)).toEqual(['docs/quy-trinh.md']);
  });

  it('T-05-68: ký tự ẩn trong danh sách @ thì thấy được, ở tên lệnh, đường dẫn lệnh và file thường; chọn thì chèn đúng đường dẫn thật', async () => {
    const { user, box, setRepo, setDisk } = await setup();
    setRepo([src('.claude/commands/a\u202eb.md', 'command', 'a\u202eb')]);
    setDisk(['docs/a\u200bc.md']);
    await user.type(box, '@a');
    await waitFor(() => expect([options()[0], options().at(-1)]).toEqual(['Lệnh /a⟨U+202E⟩b .claude/commands/a⟨U+202E⟩b.md', 'docs/a⟨U+200B⟩c.md']));
    await user.keyboard('{Enter}');
    expect(box.value).toBe('.claude/commands/a\u202eb.md ');
  });

  it('đường dẫn đầy đủ kiểu Windows trong thư mục của project → nhận ra file; tên có ký tự ẩn thì thấy được', async () => {
    const { user, box, draft, sent, setRepo } = await setup();
    setRepo([...SOURCES, src('docs/a\u202eb.md')]);
    await user.click(box);
    await user.paste('theo D:\\repos\\web shop\\docs\\quy-trinh.md và docs/a\u202eb.md');
    expect(await screen.findByText('"Soạn workflow" sẽ dựa vào: docs/quy-trinh.md, docs/a⟨U+202E⟩b.md')).toBeTruthy();
    await user.click(draft());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(processPart(sent()[0]?.attachment)).toEqual(['docs/quy-trinh.md']);
  });

  it('câu không nhắc file nào → không hỏi danh sách; gửi thường không kèm gì', async () => {
    const { user, box, draft, sent, calls } = await setup();
    await user.type(box, 'soạn quy trình sửa lỗi');
    await user.click(draft());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect([calls('workflow.repoSources'), calls('workflow.repoOutline')]).toEqual([[], []]);
    await user.click(box);
    await user.paste('xem README.md');
    await user.click(screen.getByRole('button', { name: 'Gửi' }));
    await waitFor(() => expect(calls('input.submit')).toHaveLength(2));
    expect((calls('input.submit')[1]?.input as { text: string }).text).toBe('xem README.md');
  });
});
