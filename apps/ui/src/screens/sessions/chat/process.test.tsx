// @vitest-environment jsdom
// Chọn quy trình có sẵn cho "Soạn workflow" bằng `@` trong ô chat (F05 R13, AC-05-24; T-05-50).
import { type ApiInput, type RepoSource, splitDraftMessage, workflowJsonSchemas } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { FAKE_CHECKS } from '../../projects/fake-checks.ts';
import { fakeProjectConfig } from '../../projects/fake-config.ts';
import { createFakeSettings } from '../../settings/fake.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';
import { matching, namedIn } from './process.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const src = (path: string, kind: RepoSource['kind'] = 'doc', name?: string): RepoSource => ({ path, kind, bytes: 10, ...(name === undefined ? {} : { name }) });
const RELEASE = '.claude/commands/release.md';
const SOURCES = [src(RELEASE, 'command', 'release'), src('.claude/skills/review/SKILL.md', 'skill', 'review'), src('docs/quy-trinh.md'), src('README.md')];

async function setup() {
  const engine = createFakeEngine();
  const s = fakeSession({ chat: true, state: 'waiting', waitingFor: 'input', projectId: fakeId(77) });
  let repo = SOURCES;
  engine.handle('session.get', () => s);
  engine.handle('project.files', ({ prefix }) => ({ items: [...SOURCES.map((f) => f.path), 'src/release.ts'].filter((p) => p.includes(prefix ?? '')).map((path) => ({ path, kind: 'file' as const })) }));
  engine.handle('workflow.repoSources', () => ({ configSha: 'c'.repeat(40), files: repo, left: 0 }));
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
  renderWithEngine(<ChatPane sessionId={s.id} />, { engine });
  const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Tin nhắn' });
  const calls = (name: string) => engine.calls.filter((c) => c.name === name);
  return {
    box, calls,
    user: userEvent.setup(),
    setRepo: (files: RepoSource[]) => (repo = files),
    draft: () => screen.getByRole('button', { name: 'Soạn workflow' }),
    sent: () => calls('input.submit').map((c) => splitDraftMessage((c.input as { text: string }).text)),
  };
}
/** Những file trong phần "Existing process" của tin. */
const processPart = (attachment = '') => SOURCES.map((f) => f.path).filter((p) => attachment.split('Existing process (')[1]?.includes(p));
const options = () => within(screen.getByRole('listbox', { name: 'Gợi ý file' })).getAllByRole('option').map((o) => o.textContent);

describe('file mà câu nhắc tới', () => {
  const named = (text: string, ...paths: string[]) => namedIn(text, (paths.length ? paths : SOURCES.map((f) => f.path)).map((p) => src(p)));

  it.each([
    ['theo thứ tự trong câu', 'docs/quy-trinh.md rồi .claude/commands/release.md', ['docs/quy-trinh.md', RELEASE]],
    ['sát dấu câu', 'dựa vào (docs/quy-trinh.md), `README.md`.', ['docs/quy-trinh.md', 'README.md']],
    ['cuối câu có dấu chấm', 'theo docs/quy-trinh.md.', ['docs/quy-trinh.md']],
    ['chữ Nhật viết liền', 'docs/quy-trinh.mdを使って', ['docs/quy-trinh.md']],
    ['nhắc hai lần', 'README.md và README.md', ['README.md']],
    ['là đuôi của đường dẫn khác', 'xem apps/README.md', []],
    ['là đầu của đường dẫn khác', 'xem README.md.bak và README.mdx', []],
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

  it('dán đường dẫn rồi bấm ngay, danh sách chưa về → vẫn gửi kèm file', async () => {
    const { user, box, draft, sent } = await setup();
    await user.click(box);
    await user.paste('theo docs/quy-trinh.md');
    await user.click(draft());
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
    expect((await screen.findByRole('alert')).textContent).toBe('Chưa gửi gì: một file được nhắc tới không còn trong repo. Hãy sửa lại câu rồi gửi lại.');
    expect([box.value, sent()]).toEqual([`theo ${RELEASE}`, []]);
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
