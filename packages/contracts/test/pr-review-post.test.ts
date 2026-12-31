// Đăng nhận xét của AI lên PR: hàm soạn, xếp dòng, trần, `@tên`, khai báo (F10 R21–R23; T-10-63).
import { describe, expect, it } from 'vitest';
import {
  apiEndpoint, apiKind, composePrReview, domainEventPayloadSchema, inPrDiff, MENTION_BREAK, PR_REVIEW_POST_LIMITS, type PrReviewItem, prReviewHashInput, prReviewMarker, prReviewMarkerId,
  prReviewPostProblems, prReviewPreselected, prReviewText, quoteMentions, redactSecrets,
} from '../src/index.ts';

const id = (n: number) => `01JF${String(n).padStart(22, '0')}`;
const POST = id(900);
const diff = { 'src/gio.ts': [[10, 20], [40, 41]] as [number, number][] };
const item = (n: number, over: Partial<PrReviewItem> = {}): PrReviewItem => ({ id: id(n), severity: 'major', file: 'src/gio.ts', line: 12, text: `Nhận xét ${n}`, ...over });
const compose = (items: PrReviewItem[], summary = '') => composePrReview({ items, summary, account: 'an', locale: 'vi', postId: POST, diff });

describe('soạn bản review (R21, R22)', () => {
  it('AC-10-57: dòng trong phần PR đổi thì gắn dòng; dòng ngoài, hoặc không có file, dòng thì vào phần chung kèm file:dòng', () => {
    const items = [item(1), item(2, { line: 41, severity: 'minor' }), item(3, { line: 30 }), item(4, { file: 'README.md', line: null }), item(5, { file: null, line: null })];
    const post = compose(items, 'Xem giúp phần giỏ hàng.');
    expect(post.comments).toEqual([
      { id: id(1), path: 'src/gio.ts', line: 12, body: '**major**: Nhận xét 1' },
      { id: id(2), path: 'src/gio.ts', line: 41, body: '**minor**: Nhận xét 2' },
    ]);
    expect(post.moved).toEqual([id(3), id(4), id(5)]);
    expect(post.body).toBe([
      'AI review qua aidev, an đã xem trước khi đăng.', 'Xem giúp phần giỏ hàng.', '`src/gio.ts:30` **major**: Nhận xét 3', '`README.md` **major**: Nhận xét 4', '**major**: Nhận xét 5',
      `<!-- aidev-review:${POST} -->`,
    ].join('\n\n'));
    expect([inPrDiff(diff, 'src/gio.ts', 10), inPrDiff(diff, 'src/gio.ts', 20), inPrDiff(diff, 'src/gio.ts', 21), inPrDiff(diff, 'khac.ts', 12)]).toEqual([true, true, false, false]);
    // Tên file trùng thuộc tính có sẵn của object.
    expect([inPrDiff(diff, 'constructor', 1), inPrDiff(diff, 'toString', 1), inPrDiff(diff, '__proto__', 1)]).toEqual([false, false, false]);
    expect(compose([item(1, { file: 'constructor', line: 1 })]).moved).toEqual([id(1)]);
  });

  it('câu mở đầu luôn có, theo ngôn ngữ app; phần chung rỗng thì chỉ còn câu mở đầu và dòng mã', () => {
    expect(compose([item(1)]).body).toBe(`AI review qua aidev, an đã xem trước khi đăng.\n\n<!-- aidev-review:${POST} -->`);
    expect(composePrReview({ items: [item(1)], summary: ' ', account: 'an', locale: 'ja', postId: POST, diff }).body).toMatch(/^aidev による AI レビューです。投稿前に an が確認しました。\n\n<!--/);
  });

  it('R23, R24: dòng mã đọc lại được từ phần chung; chữ khác không bị nhận nhầm', () => {
    expect(prReviewMarkerId(compose([item(1)], 'abc').body)).toBe(POST);
    expect([prReviewMarkerId('Tôi thấy ổn.'), prReviewMarkerId('<!-- aidev-review:abc -->'), prReviewMarkerId(`x\n${prReviewMarker(POST)}\r\n`)]).toEqual([null, null, POST]);
    // Chỉ dòng cuối: mã chép trong chữ của nhận xét hay phần chung không được nhận, và bị làm mất hiệu lực trước khi ghép.
    const other = prReviewMarker(id(901));
    expect(prReviewMarkerId(`${other}\nchữ khác`)).toBeNull();
    const copied = compose([item(1, { line: 99, text: `Xem ${other}` }), item(2, { text: other })], other);
    expect(prReviewMarkerId(copied.body)).toBe(POST);
    expect([copied.body, copied.comments[0]?.body].join('\n').match(/aidev-review:/g)).toHaveLength(1);
    expect(copied.body).toContain(`<!-- aidev-review :${id(901)} -->`);
  });

  it('AC-10-56: che khoá trước khi gửi, và chữ đã soạn che lại lần nữa không đổi; băm đổi khi một chữ đổi', () => {
    const secret = `token=${'k'.repeat(24)}`;
    const post = compose([item(1, { text: `Lộ ${secret} ở đây` }), item(2, { line: 99, text: `Cũng lộ ${secret}` })], `Chú ý ${secret}`);
    const all = [post.body, ...post.comments.map((c) => c.body)].join('\n');
    expect(all).not.toContain('k'.repeat(24));
    expect(redactSecrets(all)).toBe(all);
    expect(prReviewHashInput(post)).not.toBe(prReviewHashInput(compose([item(1, { text: 'Lộ ở đây' })])));
    expect(prReviewHashInput(compose([item(1)]))).toBe(prReviewHashInput(compose([item(1)])));
  });
});

describe('AC-10-62: không nhắc ai trên GitHub', () => {
  const B = MENTION_BREAK;
  const T = '`';
  const F = '```';

  it('@tên ở chữ thường được đặt trong dấu mã; email và @ đứng riêng thì để nguyên', () => {
    expect(quoteMentions('Hỏi @binh-le và @team/core nhé, (@an)')).toBe('Hỏi `@binh-le` và `@team/core` nhé, (`@an`)');
    expect(quoteMentions('@an đầu dòng\n@binh dòng hai')).toBe('`@an` đầu dòng\n`@binh` dòng hai');
    for (const same of ['gửi an@example.com', 'gửi an&#64;example.com', 'giá @ 5']) expect(quoteMentions(same)).toBe(same);
    expect(quoteMentions('_@ten_, cc/@ten, xong.@ten')).toBe('_`@ten`_, cc/`@ten`, xong.`@ten`');
    expect(quoteMentions('&#64;ten, &#x40;ten, &#064;ten, &commat;ten')).toBe('`@ten`, `@ten`, `@ten`, `@ten`');
    expect(compose([item(1, { text: 'Nhờ @binh xem' })]).comments[0]?.body).toBe('**major**: Nhờ `@binh` xem');
    expect(prReviewText('  @an  ')).toBe('`@an`');
  });

  it('tên viết liền nhau lấy cả chuỗi, vì bọc riêng tên đầu thì tên sau thành lời nhắc mới', () => {
    expect(quoteMentions('@an@binh và @an&#64;binh')).toBe('`@an@binh` và `@an&#64;binh`');
  });

  it('dấu mã lẻ cùng đoạn: bọc bằng dãy dài hơn để dấu lẻ không ghép với dấu vừa thêm', () => {
    expect(quoteMentions('mở ` lẻ rồi @ten')).toBe('mở ` lẻ rồi ``@ten``');
    expect(quoteMentions('mở ` lẻ\n\n@ten ở giữa\n\nđóng ` lẻ')).toBe('mở ` lẻ\n\n`@ten` ở giữa\n\nđóng ` lẻ');
  });

  it('chỗ hàm coi là mã: không thêm dấu mã, chỉ tách @ khỏi tên bằng ký tự ẩn', () => {
    expect(quoteMentions('đã có `@an` rồi, `@an` và @binh')).toBe(`đã có ${T}@${B}an${T} rồi, ${T}@${B}an${T} và ${T}@binh${T}`);
    expect(quoteMentions(`${F}\n@decorator\n${F}\n@ngoai`)).toBe(`${F}\n@${B}decorator\n${F}\n${T}@ngoai${T}`);
    expect(quoteMentions('~~~ts\n\n@decorator\n')).toBe(`~~~ts\n\n@${B}decorator\n`);
    expect(quoteMentions('`&#64;an`')).toBe(`${T}&#64;${B}an${T}`);
  });

  // Review T-10-63: GitHub ngắt khối mã ở những chỗ hàm này coi là còn trong mã. Mỗi dạng, mọi @tên phải được bọc hoặc được tách.
  it.each([
    ['khối mã trong danh sách', `- ${F}\n  a\n  ${F}\n- @ten`],
    ['dấu mã lẻ ở hai gạch đầu dòng liền nhau', `- mở ${T}\n- @ten\n- đóng ${T}`],
    ['dấu mã lẻ ở tiêu đề rồi tới đoạn văn', `# tiêu đề ${T}\n@ten ${T} đoạn văn`],
    ['dấu mã lẻ ở trích dẫn rồi tới danh sách', `> trích ${T}\n- @ten ${T}`],
    ['dấu mã lẻ ở hai ô của bảng', `|a|b|\n|-|-|\n|${T} x|@ten ${T}|`],
    ['dấu mã lẻ trong chú thích HTML', `<!-- ${T} -->@ten ${T}`],
    ['dòng mở khối mã có dấu mã trong phần tên', `${F} a${T}b\n@ten`],
  ])('%s', (_name, text) => {
    const out = quoteMentions(text);
    expect(out.replaceAll(`${T}@ten${T}`, '').replaceAll(`@${B}ten`, '')).not.toContain('@ten');
    expect(out.replaceAll(B, '').replaceAll(`${T}@ten${T}`, '@ten')).toBe(text);
  });

  it('bản xem trước là chữ đã đổi: soạn hai lần cho cùng một kết quả, và chữ đã đổi không đổi thêm khi soạn lại', () => {
    const text = `Xem ${T}@an${T} và @binh\n${F}\n@c\n${F}`;
    const once = prReviewText(text);
    expect(once).toBe(`Xem ${T}@${B}an${T} và ${T}@binh${T}\n${F}\n@${B}c\n${F}`);
    expect(prReviewText(once)).toBe(`Xem ${T}@${B}an${T} và ${T}@${B}binh${T}\n${F}\n@${B}c\n${F}`);
    expect(prReviewText(prReviewText(once))).toBe(prReviewText(once));
  });
});

it('AC-10-60: 51 nhận xét, một nhận xét 4 001 ký tự, tổng quá 60 000 → nêu đúng mục vượt, không cắt chữ nào', () => {
  const L = PR_REVIEW_POST_LIMITS;
  const problems = (items: PrReviewItem[], summary = '') => prReviewPostProblems(items, compose(items, summary));
  const many = Array.from({ length: 51 }, (_, i) => item(i + 1));
  expect(problems(many.slice(0, 50))).toEqual([]);
  expect(problems(many)).toEqual([{ reason: 'too_many_items', limit: 50, actual: 51 }]);
  expect(problems([item(1, { text: 'a'.repeat(L.itemChars) })])).toEqual([]);
  const long = [item(1), item(2, { text: 'a'.repeat(L.itemChars + 1) })];
  expect(problems(long)).toEqual([{ reason: 'item_too_long', id: id(2), limit: 4000, actual: 4001 }]);
  expect(compose(long).comments[1]?.body).toHaveLength('**major**: '.length + 4001);
  const big = Array.from({ length: 16 }, (_, i) => item(i + 1, { text: 'a'.repeat(L.itemChars) }));
  expect(problems(big)).toEqual([{ reason: 'post_too_long', limit: 60_000, actual: expect.any(Number) as number }]);
  expect(problems([])).toEqual([{ reason: 'no_items' }]);
  expect(problems([item(1, { text: '  ' })])).toEqual([{ reason: 'item_empty', id: id(1) }]);
});

it('R21, R23: chọn sẵn critical, major, minor; không chọn sẵn info, finding đã bỏ qua, nhận xét đã đăng', () => {
  const pick = (severity: PrReviewItem['severity'], dismissed = false, posted = false) => prReviewPreselected({ severity, dismissed, posted });
  expect([pick('critical'), pick('major'), pick('minor'), pick('info'), pick('major', true), pick('major', false, true)]).toEqual([true, true, true, false, false, false]);
});

describe('khai báo (INV-10)', () => {
  const draft = {
    prUrl: 'https://github.com/team/app/pull/7', number: 7, headSha: 'a'.repeat(40), account: 'an', postId: POST, diff, state: 'open', newCommits: 2, prHead: 'd'.repeat(40), last: null,
    items: [{ id: id(1), severity: 'major', file: 'src/gio.ts', line: 12, message: 'Sai tổng', dismissed: false, posted: false }],
  };
  const input = { sessionId: id(5), items: [{ id: id(1), text: 'Sai tổng' }], summary: '', postId: POST, previewHash: 'b'.repeat(64) };
  const ok = (name: string, side: 'input' | 'output', v: unknown) => apiEndpoint(name)?.[side].safeParse(v).success;

  it('pr.review.draft là query, pr.review.post là lệnh; không nhận loại duyệt hay yêu cầu sửa', () => {
    expect([apiKind('pr.review.draft'), apiKind('pr.review.post')]).toEqual(['query', 'command']);
    expect([ok('pr.review.draft', 'input', { sessionId: id(5) }), ok('pr.review.draft', 'output', draft), ok('pr.review.draft', 'output', { ...draft, account: null, state: null, newCommits: null, prHead: null, diff: null })]).toEqual([true, true, true]);
    expect([ok('pr.review.post', 'input', input), ok('pr.review.post', 'input', { ...input, allowPrHead: 'd'.repeat(40) })]).toEqual([true, true]);
    const bad = [{ ...input, event: 'APPROVE' }, { ...input, items: [] }, { ...input, items: [input.items[0], input.items[0]] }, { ...input, previewHash: 'x' }, { ...input, allowPrHead: 'main' }, { ...input, postId: undefined }];
    expect(bad.map((v) => ok('pr.review.post', 'input', v))).toEqual(Array(bad.length).fill(false));
    expect(ok('pr.review.post', 'output', { result: 'posted', reviewUrl: 'https://github.com/team/app/pull/7#pullrequestreview-1', count: 3 })).toBe(true);
  });

  it('event pr_review_posted không mang chữ của nhận xét', () => {
    const payload = { prUrl: draft.prUrl, sessionId: id(5), count: 3, reviewUrl: 'https://github.com/team/app/pull/7#pullrequestreview-1' };
    const schema = domainEventPayloadSchema('pr_review_posted');
    expect([schema?.safeParse(payload).success, schema?.safeParse({ ...payload, body: 'chữ' }).success, schema?.safeParse({ ...payload, count: 0 }).success]).toEqual([true, false, false]);
  });
});
