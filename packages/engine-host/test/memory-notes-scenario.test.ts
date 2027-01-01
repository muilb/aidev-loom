// T-15-36: lưu ghi nhớ trên engine thật + git thật (F15 R34–R36), workflow do người dùng tự viết.
import type { AgentErrorCode, MemoryNote, StepView } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { agentStep, checksYaml, checkStep, commitStep, PR_STEP, PR_URL, scenario, type ScenarioOptions, type Turn } from './check-scenario.ts';

const NOTE = (title: string, extra: object = {}) => ({ outcome: 'success', title, what: 'chuyện', why: 'vì', next: 'làm', paths: [], tags: [], ...extra });
const ghi = (id = 'ghi-nho', extra: object = {}) => ({ id, uses: 'agent', with: { role: 'planner', profile: 'none', memory: 'off', prompt: 'ghi lại', notes: true }, on_fail: 'ignore', ...extra });
const CHU = { type: 'string' };
const MANG = { type: 'array', items: CHU };
const ITEM = {
  type: 'object', additionalProperties: false, required: ['outcome', 'title', 'what', 'why', 'next', 'paths', 'tags', 'source'],
  properties: { outcome: { type: 'string', enum: ['success', 'failure'] }, title: CHU, what: CHU, why: CHU, next: CHU, paths: MANG, tags: MANG, source: CHU },
};
/** Bước tự viết khuôn có `notes`, không dùng `notes: true`. */
const tuViet = { id: 'tu-viet', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'x', output_schema: { type: 'object', properties: { notes: { type: 'array', items: ITEM } }, required: ['notes'], additionalProperties: false } } };
const THE = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const FROM_PR = (sha: string) => ({ prUrl: PR_URL, number: 8, headSha: sha, targetBranch: 'main', fork: false, configSha: sha });
const TAT_O_PROJECT = { '.aidev/memory.yaml': JSON.stringify({ schema: 'aidev/memory@1', consolidate: 'off' }) };
const OPTS = { timeout: 90_000 };

type Say = (t: Turn) => object[] | AgentErrorCode | undefined;
async function run(steps: readonly object[], notes: Say, o: Partial<ScenarioOptions> & { extra?: object } = {}) {
  const s = await scenario({
    files: () => ({}), workflows: { rieng: steps }, agent: (t) => (['code', 'sau'].includes(t.step) ? { [`src/lan-${t.step}-${t.attempt}.ts`]: 'export {};\n' } : undefined),
    say: (t) => {
      const r = notes(t);
      return r === undefined ? undefined : typeof r === 'string' ? { text: '', fail: r } : { text: '', structured: { notes: r } };
    }, ...o,
  });
  const x = await s.create('rieng', o.extra);
  const list = async (q: object = {}) => (await s.call<{ items: MemoryNote[] }>('query', 'memory.notes', { projectId: s.projectId, ...q })).items.reverse();
  return { ...s, x, list, turnsOf: (step: string) => s.turns.filter((t) => t.step === step) };
}

/** `notes` của dải bước: chỉ bước có gì cần nói với người dùng. */
const notesOf = async (s: Pick<Awaited<ReturnType<typeof run>>, 'call'>, sessionId: string) =>
  Object.fromEntries((await s.call<{ items: StepView[] }>('query', 'session.steps', { sessionId })).items.flatMap((i) => (i.notes ? [[i.stepId, i.notes]] : [])));

describe('lưu ghi nhớ của bước (R34, R36)', () => {
  it('AC-15-21: che khoá, bỏ khối code; nguồn do app điền; chỉ giữ đường dẫn có ở commit của session', OPTS, async () => {
    const khoa = `ghp_${'a1B2'.repeat(9)}`;
    const note = NOTE(`Gọi ${khoa}`, { what: `Trước\n\`\`\`ts\nconst k = '${khoa}';\n\`\`\`\nSau`, why: 'x'.repeat(900), paths: ['src/**', './a.ts', '/etc/passwd', '../ngoai.ts', '.aidev/x.md', 'khong-co.ts'], tags: ['outcome/success', 'auth', 'auth'], source: 'AI bịa' });
    const s = await run([agentStep(), commitStep(), tuViet], (t) => (t.step === 'tu-viet' ? [note] : undefined));
    expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
    const [n] = await s.list();
    expect(n?.content).toMatchObject({ title: 'Gọi [REDACTED]', what: 'Trước\n\nSau', paths: ['src/**', 'a.ts'], tags: ['auth'] });
    expect(n?.content.why).toBe(`${'x'.repeat(499)}…`);
    expect(n?.source).toMatchObject({ sessionId: s.x.id, stepId: 'tu-viet', cardId: null, prUrl: null });
    expect(n?.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(JSON.stringify(s.db.prepare('SELECT note_json FROM memory_notes').all())).not.toContain(khoa);
    expect(s.x.events('memory_noted')).toEqual([expect.objectContaining({ count: 1, by: 'agent' })]);
  });

  it('R37: prompt của bước có tiêu đề bài học của repo thì nhật ký ghi `sawLessons`; không có thì không ghi', OPTS, async () => {
    const muc = (id: string, type: string, body: string) => ({ [`.aidev/memory/${id}.md`]: ['---', `id: ${id}`, `type: ${type}`, `title: ${id}`, `summary: ${id}`, 'paths: [src/**]', 'sources: [{ doc: a.ts }]', '---', body, ''].join('\n') });
    const baiHoc = { ...muc('auth', 'pitfall', 'chuyện'), ...muc('muc-luc', 'moc', '- [[auth]] — nhớ khoá') };
    for (const [files, saw] of [[baiHoc, { sawLessons: true }], [{}, {}]] as const) {
      const buoc = ghi();
      const s = await run([agentStep(), commitStep(), { ...buoc, with: { ...buoc.with, summary: 'session' } }], (t) => (t.step === 'ghi-nho' ? [NOTE('a')] : undefined), { files: () => files });
      expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
      expect(s.x.events('memory_noted')).toEqual([{ count: 1, by: 'agent', stepRunId: expect.any(String) as string, ...saw }]);
    }
  });

  it('AC-15-23: khuôn tự viết cũng được lưu; hai bước cùng trả 2 thì giữ 3 và ghi lại số bị bỏ; token nằm ở phần memory của session', OPTS, async () => {
    const s = await run([agentStep(), commitStep(), tuViet, ghi()], (t) => (t.step === 'code' ? undefined : [1, 2].map((n) => NOTE(`${t.step} ${n}`, t.step === 'tu-viet' ? { source: '' } : {}))));
    expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect((await s.list()).map((n) => n.content.title)).toEqual(['tu-viet 1', 'tu-viet 2', 'ghi-nho 1']);
    expect(s.x.events('memory_noted').map(({ count, extra }) => [count, extra])).toEqual([[2, undefined], [1, 1]]);
    expect(s.turnsOf('ghi-nho')).toHaveLength(1);
    expect(await notesOf(s, s.x.id)).toEqual({ 'ghi-nho': { saved: 1, extra: 1 } });
    const { session } = await s.call<{ session: { usage: { memory?: { consolidateTokens: number } } } }>('query', 'session.get', { sessionId: s.x.id }).then((r) => ('session' in r ? r : { session: r as never }));
    expect(session.usage.memory?.consolidateTokens).toBe(15);
  });

  it('ghi bảng ghi nhớ bị lỗi thì bước vẫn đạt, session đi tiếp, ghi nhớ cũ còn nguyên, lỗi vào log', OPTS, async () => {
    const DUYET = { id: 'duyet', uses: 'approval', with: { title: 'Xem', on_changes: 'code' } };
    const s = await run([agentStep(), ghi(), DUYET, agentStep('sau')], (t) => (t.step === 'ghi-nho' ? [NOTE(`lần ${t.attempt} a`), NOTE(`lần ${t.attempt} b`)] : undefined));
    expect(await s.x.settled(), s.errors.join('; ')).toBe('waiting');
    // Hỏng ở dòng thứ hai, sau khi đã xoá bản cũ và ghi dòng đầu.
    s.db.exec("CREATE TRIGGER hong BEFORE INSERT ON memory_notes WHEN json_extract(NEW.note_json, '$.content.title') LIKE '% b' BEGIN SELECT RAISE(ABORT, 'bảng hỏng'); END");
    await s.call('command', 'approval.decide', { approvalId: s.x.pending()?.id, decision: 'request_changes', comment: 'sửa' });
    await expect.poll(() => s.turnsOf('ghi-nho').length, { timeout: 30_000 }).toBe(2);
    expect(await s.x.settled(), s.errors.join('; ')).toBe('waiting');
    expect(s.x.states('ghi-nho')).toEqual(['1:passed', '2:passed']);
    expect((await s.list()).map((n) => n.content.title)).toEqual(['lần 1 a', 'lần 1 b']);
    expect(s.errors.join()).toContain('bảng hỏng');
    expect(await notesOf(s, s.x.id)).toEqual({ 'ghi-nho': { off: 'save_failed' } });
    await s.call('command', 'approval.decide', { approvalId: s.x.pending()?.id, decision: 'approve' });
    expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(s.turnsOf('sau')).toHaveLength(1);
    expect(s.x.events('memory_noted')).toHaveLength(1);
  });

  it('ghi ghi nhớ của lần thất bại bị lỗi thì session vẫn kết thúc như thường', OPTS, async () => {
    const s = await run([ghi(), agentStep('hong')], (t) => (t.step === 'hong' ? 'auth' : []));
    const first = await s.x.settled();
    expect(await s.list()).toHaveLength(1);
    s.db.exec("DELETE FROM memory_notes; CREATE TRIGGER hong BEFORE INSERT ON memory_notes BEGIN SELECT RAISE(ABORT, 'bảng hỏng'); END");
    const again = await s.create('rieng');
    expect(await again.settled()).toBe(first);
    expect(await s.list()).toEqual([]);
    expect(s.errors.join()).toContain('bảng hỏng');
  });

  it('AC-15-23: chạy lại bước thì bản mới thay bản cũ, trừ ghi nhớ đã có người sửa', OPTS, async () => {
    const DUYET = { id: 'duyet', uses: 'approval', with: { title: 'Xem', on_changes: 'code' } };
    const s = await run([agentStep(), ghi(), DUYET], (t) => (t.step === 'ghi-nho' ? [NOTE(`lần ${t.attempt} a`), NOTE(`lần ${t.attempt} b`)] : undefined));
    expect(await s.x.settled(), s.errors.join('; ')).toBe('waiting');
    const [a] = await s.list();
    await s.call('command', 'memory.note.save', { projectId: s.projectId, noteId: a?.id, rev: a?.rev, content: { ...a?.content, next: 'người sửa' } });
    await s.call('command', 'approval.decide', { approvalId: s.x.pending()?.id, decision: 'request_changes', comment: 'sửa' });
    await expect.poll(() => s.turnsOf('ghi-nho').length, { timeout: 30_000 }).toBe(2);
    expect(await s.x.settled(), s.errors.join('; ')).toBe('waiting');
    expect((await s.list()).map((n) => [n.content.title, n.edited])).toEqual([['lần 1 a', true], ['lần 2 a', false], ['lần 2 b', false]]);
  });

  it.each([
    ['team', { '.aidev/project.yaml': JSON.stringify({ schema: 'aidev/project@1', restrict: { memory_proposals: 'deny' } }) }],
    ['project', TAT_O_PROJECT],
  ])('AC-15-24: tắt theo %s: bước `notes: true` là `skipped`, không có lượt AI nào; khuôn tự viết vẫn chạy, không lưu và có lý do; thất bại cũng không ghi', OPTS, async (reason, files) => {
    const s = await run([agentStep(), commitStep(), tuViet, ghi(), { ...agentStep('hong') }], (t) => (t.step === 'hong' ? 'auth' : t.step === 'code' ? undefined : [NOTE('x', { source: '' })]), { files: () => files });
    expect(await s.x.settled(), s.errors.join('; ')).toMatch(/^failed/);
    expect(s.x.states('ghi-nho')).toEqual(['1:skipped']);
    expect([s.turnsOf('tu-viet').length, s.turnsOf('ghi-nho').length]).toEqual([1, 0]);
    expect(s.x.events('memory_consolidate_skipped')).toEqual([expect.objectContaining({ reason }), expect.objectContaining({ reason })]);
    expect(await notesOf(s, s.x.id)).toEqual({ 'tu-viet': { off: reason }, 'ghi-nho': { off: reason } });
    expect(await s.list()).toEqual([]);
  });

  it('AC-15-23: `when` sai thì không có lượt AI nào và không lưu gì', OPTS, async () => {
    const s = await run([agentStep(), ghi('ghi-nho', { when: "steps.code.status == 'failed'" })], () => [NOTE('x')]);
    expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect([s.turnsOf('ghi-nho').length, (await s.list()).length, s.x.events('memory_consolidate_skipped').length]).toEqual([0, 0, 0]);
  });

  it.each(['thẻ', 'PR'])('AC-15-23: session làm %s: thẻ thì ghi nhớ có nguồn thẻ; bắt đầu từ PR thì không có lượt AI nào và không lưu', OPTS, async (kind) => {
    const DUYET = { id: 'duyet', uses: 'approval', with: { title: 'Xem' } };
    const s = await run([agentStep(), DUYET, ghi()], (t) => (t.step === 'ghi-nho' ? [NOTE('x')] : undefined));
    expect(await s.x.settled(), s.errors.join('; ')).toBe('waiting');
    if (kind === 'thẻ') s.db.prepare("INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at) SELECT 'giu-1', id, project_id, ?, 1, 1 FROM sessions").run(THE);
    else {
      const pin = JSON.parse(s.db.prepare('SELECT workspace_pin_json AS p FROM sessions').get<{ p: string }>()?.p ?? '') as { baseSha: string };
      s.db.prepare('UPDATE sessions SET workspace_pin_json = ?').run(JSON.stringify({ ...pin, fromPr: FROM_PR(pin.baseSha) }));
    }
    await s.call('command', 'approval.decide', { approvalId: s.x.pending()?.id, decision: 'approve' });
    expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect((await s.list()).map((n) => n.source.cardId)).toEqual(kind === 'thẻ' ? [THE] : []);
    expect([s.turnsOf('ghi-nho').length, s.x.events('memory_consolidate_skipped').map((e) => e.reason)]).toEqual(kind === 'thẻ' ? [1, []] : [0, ['from_pr']]);
  });

  it('AC-15-24: ghi nhớ đang tắt mà khuôn tự viết trả danh sách rỗng: không có gì bị mất nên không nói gì', OPTS, async () => {
    const s = await run([agentStep(), commitStep(), tuViet], (t) => (t.step === 'tu-viet' ? [] : undefined), { files: () => TAT_O_PROJECT });
    expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect([s.turnsOf('tu-viet').length, s.x.events('memory_consolidate_skipped').length]).toEqual([1, 0]);
    expect(await notesOf(s, s.x.id)).toEqual({});
  });

  it('còn dưới 5 % budget: bước ghi nhớ bị bỏ qua, session vẫn xong (R36)', OPTS, async () => {
    const s = await run([agentStep(), ghi()], () => [NOTE('x')], { extra: { budget: { tokens: 1000 } }, say: (t) => (t.step === 'code' ? { text: 'x', tools: [{ type: 'usage', scope: 'call', input: 940, output: 5, cacheRead: 0, cacheWrite: 0 }] } : undefined) });
    expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(s.x.events('memory_consolidate_skipped')).toEqual([expect.objectContaining({ reason: 'budget' })]);
  });
});

describe('ghi nhớ của lần thất bại (R35)', () => {
  const LOI: AgentErrorCode[] = ['auth', 'max_turns'];
  it.each(LOI)('AC-15-40: bước trước PR lỗi %s: đúng một ghi nhớ, chỉ có tên bước, mã lý do và số lần quay lại; chạy tiếp mà xong thì tự bỏ', OPTS, async (code) => {
    let hong = true;
    const s = await run([agentStep(), { ...agentStep('sau'), on_fail: { goto: 'code', max_attempts: 1, feedback: 'none' } }, ghi()], (t) => (t.step === 'sau' && hong ? code : t.step === 'ghi-nho' ? [] : undefined));
    expect(await s.x.settled(), s.errors.join('; ')).toMatch(/^failed/);
    const [n, ...rest] = await s.list();
    expect(rest).toEqual([]);
    expect(n).toMatchObject({ origin: 'engine', edited: false, content: { outcome: 'failure', title: '', what: '' }, stop: { stepId: 'sau', loops: code === 'auth' ? 0 : 1 } });
    expect(s.turnsOf('ghi-nho')).toHaveLength(0);
    hong = false;
    await s.call('command', 'session.resume', { sessionId: s.x.id });
    await expect.poll(() => s.x.session()?.state, { timeout: 30_000 }).toBe('succeeded');
    expect(await s.list()).toEqual([]);
  });

  it.each<AgentErrorCode>(['auth', 'quota', 'internal'])('AC-15-40: đã có PR rồi bước ghi nhớ lỗi %s: session vẫn xong, không có ghi nhớ nào', OPTS, async (code) => {
    const s = await run([agentStep(), commitStep(), checkStep(['unit']), PR_STEP, ghi()], (t) => (t.step === 'ghi-nho' ? code : undefined), { remote: true, files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }) });
    expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(await s.list()).toEqual([]);
  });

  it('workflow không có bước ghi nhớ, hay `when` của nó sai theo tham số: thất bại không ghi gì', OPTS, async () => {
    for (const steps of [[agentStep()], [agentStep(), ghi('ghi-nho', { when: 'params.ghiNho' })]]) {
      const s = await run(steps, () => 'auth', { params: { ghiNho: { type: 'boolean', default: false, label: 'Ghi nhớ' } } });
      expect(await s.x.settled(), s.errors.join('; ')).toMatch(/^failed/);
      expect(await s.list()).toEqual([]);
    }
  });
});

it('thêm, sửa, bỏ, lấy lại: bản cũ hơn thì báo, chữ người gõ cũng được che, ghi nhớ đã bỏ quá 30 ngày thì xoá khi mở app', OPTS, async () => {
  const s = await run([agentStep(), ghi()], (t) => (t.step === 'ghi-nho' ? [NOTE('của AI')] : undefined), { dbOnDisk: true });
  expect(await s.x.settled(), s.errors.join('; ')).toBe('succeeded');
  const { projectId } = s;
  const { source: _s, ...content } = NOTE('tự viết', { what: 'token = ghp_abcdefghij0123456789abcd', paths: ['./src/a.ts'] }) as ReturnType<typeof NOTE> & { source?: unknown };
  const save = (input: object) => s.send('command', 'memory.note.save', { projectId, ...input });
  const added = await s.call<{ note: MemoryNote }>('command', 'memory.note.save', { projectId, sessionId: s.x.id, cardId: THE, content });
  expect(added.note).toMatchObject({ origin: 'user', edited: true, rev: 1, content: { paths: ['src/a.ts'] }, source: { sessionId: s.x.id, cardId: THE, stepId: null } });
  expect(added.note.content.what).not.toContain('ghp_');
  expect(s.x.events('memory_noted').at(-1)).toMatchObject({ count: 1, by: 'user' });

  const noteId = added.note.id;
  const edited = await s.call<{ note: MemoryNote }>('command', 'memory.note.save', { projectId, noteId, rev: 1, content: { ...content, title: 'sửa lại' }, lesson: { summary: 'Nhớ gọi X' } });
  expect(edited.note).toMatchObject({ rev: 2, content: { title: 'sửa lại' }, lesson: { summary: 'Nhớ gọi X' } });
  expect((await save({ noteId, rev: 1, content })).error).toMatchObject({ code: 'conflict', reason: 'rev' });
  expect((await save({ content: { ...content, paths: ['../x'] } })).error).toMatchObject({ code: 'validation_failed', fieldErrors: { paths: 'not_in_repo' } });
  // Nguồn theo cùng luật, cả khi thêm lẫn khi sửa; sai thì không lưu gì.
  for (const source of ['../x', '/etc/passwd', '.aidev/memory/a.md', 'https://x.example/khong-phai-pr', `docs/ghp_${'a1B2'.repeat(9)}`]) {
    for (const to of [{}, { noteId, rev: 2 }]) expect((await save({ ...to, content, lesson: { source } })).error, source).toMatchObject({ code: 'validation_failed', fieldErrors: { source: 'bad_source' } });
  }
  // Tóm tắt cũng vậy: chỉ có khối code thì không lưu.
  for (const to of [{}, { noteId, rev: 2 }]) expect((await save({ ...to, content, lesson: { summary: '```a```' } })).error).toMatchObject({ code: 'validation_failed', fieldErrors: { summary: 'required' } });
  expect((await s.list()).map((n) => [n.rev, n.lesson])).toEqual(expect.arrayContaining([[2, { summary: 'Nhớ gọi X' }], [1, null]]));
  expect((await s.list()).length).toBe(2);
  expect((await save({ content: { ...content, title: '```a```' } })).error).toMatchObject({ fieldErrors: { title: 'required' } });
  expect((await save({ sessionId: THE, content })).error?.code).toBe('not_found');
  // Lấy lại thì giữ nguyên phần bài học đã sửa.
  const drop = (id: string | undefined) => s.call<{ note: MemoryNote }>('command', 'memory.note.drop', { projectId, noteId: id });
  expect((await drop(noteId)).note).toMatchObject({ state: 'dropped', decidedAt: expect.any(Number) as number });
  expect((await save({ noteId, rev: 2, content })).error).toMatchObject({ reason: 'state' });
  // R37: chỉ ghi nhớ đang mở mới đưa lên trạm được. Đang mở thì đi tới bước hỏi trạm (máy này chưa nối).
  const toStation = async () => (await s.send('command', 'memory.note.toStation', { projectId, noteId, rev: 2 })).error?.reason;
  const state = (to: string) => s.db.prepare('UPDATE memory_notes SET state = ? WHERE id = ?').run(to, noteId);
  const reasons = [await toStation()];
  for (const to of ['chosen', 'open', 'dropped']) reasons.push((state(to), await toStation()));
  expect(reasons).toEqual(['not_open', 'not_open', 'not_joined', 'not_open']);
  expect((await s.call<{ note: MemoryNote }>('command', 'memory.note.restore', { projectId, noteId })).note).toMatchObject({ state: 'open', decidedAt: null, lesson: { summary: 'Nhớ gọi X' } });

  const page = await s.call<{ items: MemoryNote[]; nextCursor: string }>('query', 'memory.notes', { projectId, limit: 1 });
  expect(page.items.map((n) => n.id)).toEqual([noteId]);
  const rest = await s.call<{ items: MemoryNote[]; nextCursor: null }>('query', 'memory.notes', { projectId, limit: 1, cursor: page.nextCursor });
  expect([rest.items[0]?.content.title, rest.nextCursor]).toEqual(['của AI', null]);

  // R39: không ai chọn và không ai bỏ thì giữ mãi, dù đã cũ.
  const old = (await s.call<{ note: MemoryNote }>('command', 'memory.note.save', { projectId, content: { ...content, title: 'chưa ai chọn' } })).note.id;
  s.db.prepare('UPDATE memory_notes SET created_at = created_at - ? WHERE id = ?').run(31 * 86_400_000, old);

  await drop(noteId);
  await drop(rest.items[0]?.id);
  s.db.prepare('UPDATE memory_notes SET decided_at = decided_at - ? WHERE id = ?').run(31 * 86_400_000, noteId);
  s.reopen(s.x.id);
  expect((await s.list()).map((n) => [n.content.title, n.state])).toEqual([['của AI', 'dropped'], ['chưa ai chọn', 'open']]);
});
