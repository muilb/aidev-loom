// T-10-64 (F10 R21–R23; ADR-036): gửi một bản review và tìm lại bản đã đăng, bằng `gh` giả. Không gọi GitHub thật.
import { type ProcessResult, prReviewMarker } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { findPrReview, type GhClient, readPrReviewState, sendPrReview } from '../src/index.ts';

const AT = { repo: '/r', prUrl: 'https://github.com/team/app/pull/7' };
const SHA = 'a'.repeat(40);
const ID = '01JF0000000000000000000000';
const OTHER = '01JF0000000000000000000001';
const LINK = `${AT.prUrl}#pullrequestreview-1`;
const POST = { body: `Phần chung\n\n${prReviewMarker(ID)}`, comments: [{ id: OTHER, path: 'src/a.ts', line: 3, body: '**major**: lỗi "x"\ndòng hai' }] };

function fakeGh(...answers: Partial<ProcessResult>[]) {
  const calls: { args: readonly string[]; stdin: string; signal: unknown }[] = [];
  const gh: GhClient = {
    run: async (_cwd, args, o) => {
      const out = answers[calls.length];
      calls.push({ args, stdin: o?.stdin ?? '', signal: o?.signal });
      if (!out) throw new Error('gọi gh quá số lần dự kiến');
      return { outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', ...out };
    },
  };
  return { gh, calls };
}
const data = (d: unknown) => ({ stdout: JSON.stringify({ data: d }) });

describe('gửi bản review (R22)', () => {
  it('AC-10-56, AC-10-57: đúng một lệnh, loại bình luận, gắn vào commit đã review, chữ không đổi ký tự nào', async () => {
    const f = fakeGh({ stdout: JSON.stringify({ html_url: LINK }) });
    expect(await sendPrReview(f.gh, { ...AT, headSha: SHA, post: POST })).toEqual({ result: 'posted', reviewUrl: LINK });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.args).toEqual(['api', 'repos/team/app/pulls/7/reviews', '--hostname=github.com', '--method=POST', '--input=-']);
    expect(JSON.parse(f.calls[0]?.stdin ?? '')).toEqual({
      commit_id: SHA, event: 'COMMENT', body: POST.body, comments: [{ path: 'src/a.ts', line: 3, side: 'RIGHT', body: POST.comments[0]?.body }],
    });
  });

  it('AC-10-60 (phần gửi): GitHub từ chối → refused kèm câu trả lời đã che khoá; lệnh chưa ra khỏi máy cũng là refused', async () => {
    const key = `ghp_${'a1B2c3D4e5'.repeat(4)}`.slice(0, 40);
    const body = JSON.stringify({ message: 'Unprocessable Entity', errors: ['Line could not be resolved', { message: key }] });
    const r = await sendPrReview(fakeGh({ exitCode: 1, stdout: body, stderr: 'gh: Unprocessable Entity (HTTP 422)' }).gh, { ...AT, headSha: SHA, post: POST });
    expect(r).toMatchObject({ result: 'refused', message: expect.stringContaining('Unprocessable Entity Line could not be resolved') });
    expect(JSON.stringify(r)).not.toContain(key);
    for (const out of [{ outcome: 'spawn_error' as const, exitCode: null }, { exitCode: 4, stderr: 'To get started with GitHub CLI, please run: gh auth login' }, { exitCode: 1, stderr: 'gh: Not Found (HTTP 404)' }]) {
      expect(await sendPrReview(fakeGh(out).gh, { ...AT, headSha: SHA, post: POST })).toMatchObject({ result: 'refused' });
    }
  });

  it.each<[string, Partial<ProcessResult>]>([
    ['quá giờ', { outcome: 'timeout', exitCode: null }], ['bị dừng', { outcome: 'aborted', exitCode: null }], ['mất mạng', { exitCode: 1, stderr: 'error connecting to api.github.com' }],
    ['lỗi máy chủ', { exitCode: 1, stderr: 'gh: Bad Gateway (HTTP 502)' }], ['máy chủ báo quá giờ', { exitCode: 1, stderr: 'gh: Request Timeout (HTTP 408)' }],
    ['câu trả lời không đọc được', { stdout: '<html>' }], ['thiếu link', { stdout: '{}' }], ['link ở nơi khác', { stdout: JSON.stringify({ html_url: 'https://x.test/1' }) }],
  ])('AC-10-58: %s → unknown, không tự gửi lại', async (_, out) => {
    const f = fakeGh(out);
    expect(await sendPrReview(f.gh, { ...AT, headSha: SHA, post: POST })).toEqual({ result: 'unknown' });
    expect(f.calls).toHaveLength(1);
  });
});

describe('tìm mã đã đăng (R23)', () => {
  const review = (body: string, login: string | null = 'An') => ({ body, url: LINK, author: login === null ? null : { login } });
  const reviews = (nodes: unknown[], hasNextPage: unknown = false, endCursor: string | null = null) => data({ repository: { pullRequest: { reviews: { pageInfo: { hasNextPage, endCursor }, nodes } } } });
  const find = (...answers: Partial<ProcessResult>[]) => {
    const f = fakeGh(...answers);
    return { ...f, result: findPrReview(f.gh, { ...AT, account: 'an', postId: ID }) };
  };

  it('AC-10-58: thấy mã ở trang sau → trả link; hỏi đúng tài khoản và nối tiếp trang', async () => {
    const f = find(reviews([review(`x\n\n${prReviewMarker(OTHER)}`)], true, 'c1'), reviews([review(POST.body)]));
    expect(await f.result).toEqual({ ok: true, reviewUrl: LINK });
    expect(f.calls.map((c) => (JSON.parse(c.stdin) as { variables: object }).variables)).toMatchObject([{ author: 'an', after: null, number: 7 }, { author: 'an', after: 'c1' }]);
  });

  it('người khác chép dòng mã, hay mã nằm giữa bài → không tính', async () => {
    expect(await find(reviews([review(POST.body, 'binh'), review(POST.body, null), review(`${prReviewMarker(ID)}\nchữ sau`)])).result).toEqual({ ok: true, reviewUrl: null });
  });

  it('AC-10-58: chưa đọc hết hay không đọc được → lỗi, không bao giờ là "không có"', async () => {
    expect(await find(reviews([], true, null)).result).toEqual({ ok: false, error: 'failed' });
    expect(await find(reviews([], null)).result).toEqual({ ok: false, error: 'failed' });
    expect(await find(reviews([], true, 'c1'), { outcome: 'timeout', exitCode: null }).result).toEqual({ ok: false, error: 'offline' });
    expect(await find(data({ repository: { pullRequest: null } })).result).toEqual({ ok: false, error: 'no_access' });
    expect(await find(data({ repository: { pullRequest: {} } })).result).toMatchObject({ ok: false });
    expect(await find(...Array.from({ length: 20 }, () => reviews([], true, 'c'))).result).toEqual({ ok: false, error: 'failed' });
  });
});

describe('trạng thái PR trước khi đăng (R22, R23)', () => {
  const read = (pr: object | null, login = 'An') => readPrReviewState(fakeGh(data({ viewer: { login }, repository: { pullRequest: pr } })).gh, { ...AT, headSha: SHA });
  const pr = (names: string[], totalCount = names.length, state = 'OPEN') => {
    const oids = names.map((n) => n.padEnd(40, n));
    return { state, headRefOid: oids.at(-1), commits: { totalCount, nodes: oids.map((oid) => ({ commit: { oid } })) } };
  };

  it('AC-10-59 (phần đọc): đếm commit mới; đẩy đè mất commit đã review → vẫn báo có commit mới', async () => {
    expect(await read(pr(['0', SHA]))).toEqual({ ok: true, account: 'An', state: 'open', prHead: SHA, newCommits: 0 });
    expect(await read(pr([SHA, '1', '2']))).toMatchObject({ prHead: '2'.repeat(40), newCommits: 2 });
    expect(await read(pr(['1', '2', '3']))).toMatchObject({ newCommits: 3 });
    expect(await read(pr([SHA, '1'], 2, 'MERGED'))).toMatchObject({ state: 'merged' });
  });

  it('PR không có, trạng thái lạ, thiếu tài khoản → không đọc được', async () => {
    expect(await read(null)).toEqual({ ok: false, error: 'no_access' });
    expect(await read(pr([SHA], 1, 'LẠ'))).toEqual({ ok: false, error: 'failed' });
    expect(await read(pr([SHA]), '')).toEqual({ ok: false, error: 'failed' });
    expect(await readPrReviewState(undefined, { ...AT, headSha: SHA })).toEqual({ ok: false, error: 'gh_missing' });
    expect(await readPrReviewState(fakeGh().gh, { repo: '/r', prUrl: 'https://github.com/team/app/issues/7', headSha: SHA })).toEqual({ ok: false, error: 'host_unsupported' });
  });
});
