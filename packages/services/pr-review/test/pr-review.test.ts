// Nguồn của PR và điều kiện bắt đầu (F10 R18–R20; T-10-58) với bộ đọc GitHub giả và kho bản nháp giả.
import { type FromPrInput, PR_SOURCE_LIMITS, type PrSource, prSourceText, REDACTED, redactSecrets, type Workflow } from '@aidev/contracts';
import type { PrSourcePort } from '@aidev/kernel';
import { expect, it } from 'vitest';
import { createPrSources, createPrStart, type PrCard, type PrFilePort } from '../src/index.ts';

const P = `01J${'P'.padStart(23, '0')}`;
const CARD = `01J${'C'.padStart(23, '0')}`;
const SHA = 'a'.repeat(40);
const URL = 'https://github.com/acme/web/pull/7';
// Ghép lúc chạy để file test không chứa chuỗi có dạng khoá.
const SECRET = `ghp_${'A1b2C3d4'.repeat(5)}`;

const feedback = (id: string, body: string): PrSource['feedback'][number] => ({
  id, contentHash: 'c'.repeat(64), kind: 'comment', author: 'lan', bot: false, prAuthor: false, body, createdAt: 1_700_000_000_000, url: URL, resolved: false,
}) as PrSource['feedback'][number];
const pr = (over: Partial<PrSource> = {}): PrSource => ({
  prUrl: URL, number: 7, title: 'Sửa giỏ hàng', author: 'an', bot: false, draft: false, fork: false, description: 'Tính lại tổng.', headSha: SHA, targetBranch: 'main',
  commits: 2, changedFiles: 3, files: [{ path: 'src/gio.ts', flagged: false }, { path: 'src/tong.ts', flagged: false }, { path: 'README.md', flagged: false }], submodules: false, lfs: false, feedback: [feedback('c1', 'Thiếu test giỏ trống')], hasOlder: false, skipped: 0, card: null, ...over,
});
const card: PrCard = { title: 'Giỏ hàng', request: 'Tổng = giá × số lượng', criteria: ['Giỏ trống ra 0'], rework: [], comments: [{ id: CARD, author: 'binh', at: 1_700_000_000_000, text: 'Xem cả phần thuế' }] };

const agent = (id: string, profile: string, over: object = {}) => ({ id, uses: 'agent', with: { role: 'reviewer', profile, prompt: '{{ session.request }}' }, ...over });
const wf = (steps: object[], over: object = {}): Workflow => ({ id: 'review-pr', name: 'r', workspace: 'worktree', steps, ...over }) as unknown as Workflow;
const READ_ONLY = wf([agent('look', 'read-only'), { id: 'rv', uses: 'review', with: {} }]);

function setup(source: PrSource = pr(), cards: PrCard | null = card) {
  const state = { source, reads: 0 };
  const kept = new Map<string, string>();
  const file: PrFilePort = {
    keep(_name, text) {
      const id = `01J${String(kept.size).padStart(23, '0')}`;
      kept.set(id, redactSecrets(text));
      return { id, kept: kept.get(id) ?? '' };
    },
    drop: (id) => void kept.delete(id),
  };
  const sources = createPrSources({
    pr: { open: () => Promise.resolve({ ok: true, items: [], more: false }), read: () => Promise.resolve((state.reads++, { ok: true, source: state.source })) },
    card: ({ cardId }) => (cardId === CARD ? cards : null),
  });
  const start = createPrStart({ sources, file, baseBranch: () => 'main' });
  /** Người dùng mở màn chọn, rồi bấm Bắt đầu với đúng bản đã xem. */
  const seen = async (over: Partial<FromPrInput> = {}, cardId?: string): Promise<{ input: FromPrInput; shown: string }> => {
    const view = await sources.view({ projectId: P, prUrl: URL, cardId });
    if (!view.ok) throw new Error(view.error);
    const input = { prUrl: URL, headSha: view.source.headSha, contentHash: view.contentHash, excluded: [], ...(cardId ? { cardId } : {}), ...over };
    return { input, shown: prSourceText(view.source, new Set(input.excluded)).text };
  };
  return { state, kept, sources, start, seen };
}
/** Như lõi gọi: `open`, `check` khi đã chốt workflow, `keep` sau cùng. */
async function go(start: PrSourcePort, fromPr: FromPrInput, workflow: Workflow = READ_ONLY) {
  const opened = await start.open({ projectId: P, fromPr });
  opened.check(workflow);
  return { pr: opened.target, id: opened.keep() };
}
const reason = (p: Promise<unknown>) => p.then(() => 'created', (e: { error?: { code?: string; reason?: string } }) => `${e.error?.code}/${e.error?.reason}`);

it('AC-10-49: file giữ lại trùng từng ký tự với bản đã xem, có tên người viết và nguồn; mục bỏ chọn không có trong file', async () => {
  const { kept, start, seen } = setup();
  const all = await seen({}, CARD);
  const a = await go(start, all.input);
  expect(kept.get(a.id)).toBe(all.shown);
  expect(all.shown).toContain('[GitHub comment by "lan"');
  expect(all.shown).toContain('[Card comment by "binh"');
  expect(all.shown).toContain('for reference only');
  // Session nhớ mã thẻ để "Chạy lại" (T-10-73), không giữ chữ của thẻ.
  expect(a.pr).toEqual({ prUrl: URL, number: 7, headSha: SHA, targetBranch: 'main', fork: false, cardId: CARD });
  expect((await go(start, (await seen()).input)).pr).not.toHaveProperty('cardId');

  const less = await seen({ excluded: ['pr:c1'] }, CARD);
  const b = await go(start, less.input);
  expect(kept.get(b.id)).toBe(less.shown);
  expect(less.shown).not.toContain('Thiếu test giỏ trống');
});

it('AC-10-50 (INV-12): khoá trong mô tả PR, góp ý, thẻ và bình luận trên thẻ đều bị che trước khi hiện, băm và giữ', async () => {
  const leaky = pr({ description: `token ${SECRET}`, feedback: [feedback('c1', `dùng ${SECRET} nhé`)] });
  const { kept, sources, start, seen } = setup(leaky, { ...card, request: `khoá ${SECRET}`, comments: card.comments.map((c) => ({ ...c, text: SECRET })) });
  const view = await sources.view({ projectId: P, prUrl: URL, cardId: CARD });
  expect(JSON.stringify(view)).not.toContain(SECRET);
  expect(JSON.stringify(view).split(REDACTED).length - 1).toBe(4);
  const { input } = await seen({}, CARD);
  const { id } = await go(start, input);
  expect(kept.get(id)).not.toContain(SECRET);
});

it('R18, R19: PR có commit mới hoặc nội dung đổi sau lúc xem thì không giữ file nào', async () => {
  const { state, kept, start, seen } = setup();
  const { input } = await seen();
  state.source = pr({ headSha: 'b'.repeat(40) });
  expect(await reason(go(start, input, READ_ONLY))).toBe('conflict/pr_head_moved');
  state.source = pr({ feedback: [feedback('c1', 'Đã sửa lời')] });
  expect(await reason(go(start, input, READ_ONLY))).toBe('conflict/pr_content_changed');
  state.source = pr();
  expect(await reason(go(start, { ...input, cardId: `01J${'X'.padStart(23, '0')}` }))).toBe('not_found/no_card');
  expect(kept.size).toBe(0);
});

it('AC-10-52: workflow ghi file, commit, tạo PR, loại bước chưa khai, loop input, không worktree, không nhận yêu cầu đều bị khoá kèm lý do, không giữ file nào', async () => {
  const cases: [Workflow, string][] = [
    [wf([agent('fix', 'workspace-write')]), 'writes_files'],
    [wf([agent('look', 'read-only'), { id: 'c', uses: 'git.commit' }]), 'git_commit'],
    [wf([agent('look', 'read-only'), { id: 'p', uses: 'git.pr' }]), 'git_pr'],
    [wf([{ id: 'f', uses: 'fanout' }]), 'step_type'],
    [wf([agent('talk', 'chat', { loop: 'input' })]), 'loop_input'],
    [wf([agent('look', 'read-only')], { workspace: 'none' }), 'no_worktree'],
    [wf([agent('look', 'read-only')], { input: { request: 'none' } }), 'no_request'],
  ];
  const { kept, start, seen } = setup();
  const { input } = await seen();
  for (const [workflow, block] of cases) {
    expect(await reason(go(start, input, workflow))).toBe(`validation_failed/pr_workflow_${block}`);
  }
  expect(kept.size).toBe(0);
});

it('AC-10-52: workflow có check phải được đồng ý, và PR từ bản fork thì bị từ chối', async () => {
  const withCheck = wf([agent('look', 'read-only'), { id: 'unit', uses: 'check', with: {} }]);
  const { state, kept, start, seen } = setup();
  const { input } = await seen();
  expect(await reason(go(start, input, withCheck))).toBe('validation_failed/pr_checks_not_allowed');
  expect(await reason(go(start, { ...input, allowChecks: true }, withCheck))).toBe('created');
  state.source = pr({ fork: true });
  const fork = await seen({ allowChecks: true });
  expect(await reason(go(start, fork.input, withCheck))).toBe('validation_failed/pr_fork_checks');
  expect(await reason(go(start, fork.input))).toBe('created');
  expect(kept.size).toBe(2);
});

it('AC-10-52, T-10-70: chưa đọc đủ danh sách file thì không chạy được workflow có check, dù đã đồng ý; workflow không có check thì vẫn được', async () => {
  const withCheck = wf([agent('look', 'read-only'), { id: 'unit', uses: 'check', with: {} }]);
  const { state, kept, start, seen } = setup(pr({ changedFiles: 4 }));
  const { input } = await seen({ allowChecks: true });
  expect(await reason(go(start, input, withCheck))).toBe('validation_failed/pr_files_incomplete');
  expect(kept.size).toBe(0);
  expect(await reason(go(start, input))).toBe('created');
  state.source = pr({ changedFiles: 3 });
  expect(await reason(go(start, (await seen({ allowChecks: true })).input, withCheck))).toBe('created');
});

it('AC-10-52: PR nhắm vào branch khác branch base của project thì không chạy được workflow có check, dù đã đồng ý; workflow chỉ đọc thì vẫn được', async () => {
  const withCheck = wf([agent('look', 'read-only'), { id: 'unit', uses: 'check', with: {} }]);
  const { kept, start, seen } = setup(pr({ targetBranch: 'release/1' }));
  const { input } = await seen({ allowChecks: true });
  expect(await reason(go(start, input, withCheck))).toBe('validation_failed/pr_other_base_checks');
  expect(kept.size).toBe(0);
  expect(await reason(go(start, input))).toBe('created');
});

it('đọc PR lỗi thì trả đúng mã của bộ đọc', async () => {
  const sources = createPrSources({ pr: { open: () => Promise.resolve({ ok: false, error: 'gh_missing' }), read: () => Promise.resolve({ ok: false, error: 'other_repo' }) } });
  expect(await sources.open(P)).toEqual({ ok: false, error: 'gh_missing' });
  expect(await sources.view({ projectId: P, prUrl: URL })).toEqual({ ok: false, error: 'other_repo' });
  const start = createPrStart({ sources, file: { keep: () => ({ id: P, kept: '' }), drop: () => undefined }, baseBranch: () => 'main' });
  expect(await reason(go(start, { prUrl: URL, headSha: SHA, contentHash: 'd'.repeat(64), excluded: [] }, READ_ONLY))).toBe('validation_failed/pr_other_repo');
});

it('bản giữ lại khác bản đã xem thì bỏ bản nháp và báo lý do riêng, không báo là PR đã đổi', async () => {
  const { sources, seen } = setup();
  const dropped: string[] = [];
  const start = createPrStart({ sources, file: { keep: (_n, text) => ({ id: P, kept: `${text}!` }), drop: (id) => void dropped.push(id) }, baseBranch: () => 'main' });
  expect(await reason(go(start, (await seen()).input))).toBe('validation_failed/pr_source_not_stable');
  expect(dropped).toEqual([P]);
});

it('review T-10-58: ba ca (chữ kết thúc bằng `token:`, cắt giữa chữ đã che, tên branch đích có dạng khoá) từng làm bản giữ lại khác bản đã xem nay bắt đầu được', async () => {
  const cutInside = `${'x'.repeat(PR_SOURCE_LIMITS.comment - 12)} token=${REDACTED}`;
  const { kept, start, seen } = setup(pr({ targetBranch: `token=${'k'.repeat(16)}`, feedback: [feedback('a', 'Nhớ đổi token:'), feedback('b', cutInside)] }));
  const { input, shown } = await seen();
  const { id } = await go(start, input);
  expect(kept.get(id)).toBe(shown);
  expect(shown.split('[GitHub comment by "lan"').length - 1).toBe(2);
  expect(shown).not.toContain('k'.repeat(16));
});
