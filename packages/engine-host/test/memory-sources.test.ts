// Nguồn memory `episodes` (F15 R3) và `personal` (R4) trên DB thật với migration thật (T-15-04). Package `service-memory`
// không import được adapter store nên test nằm ở engine-host.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openStore } from '@aidev/adapter-store';
import { type AuditKeyring, type Db, type MemoryUnit, MemoryUnitSchema, utf8Bytes } from '@aidev/contracts';
import { runtimeOf, stepRegistry, type StepType } from '@aidev/kernel';
import { createEpisodeSource, createPersonalSource, EPISODE_LIMITS, NO_STORE_VERSION, PERSONAL_MAX } from '@aidev/service-memory';
import { BUILTIN_STEP_TYPES } from '@aidev/steps';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EPISODE_TAGS } from '@aidev/service-memory-retrieval';
import { startEngine, WORKFLOWS_DIR } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));

const REF = { projectId: 'p1', root: '/khong-doc', configSha: 'c'.repeat(40) };
const SHA = 'a'.repeat(40);
const TOKEN = 'src/auth/token.ts';
// Ghép lúc chạy để secret-scan không báo nhầm.
const GHP = ['ghp', 'Q7'.repeat(18)].join('_');
const WORKFLOW = { workflow: { id: 'implement', title: 'Implement', steps: [{ id: 'code', uses: 'agent' }, { id: 'kiem', uses: 'check' }, { id: 'pr', uses: 'git.pr' }] } };

interface FindingSeed { file?: string | null; line?: number | null; severity?: string; message: string; state?: string }
interface Seed {
  project?: string | null; title?: string; request?: string | null; state?: string; reason?: string; endedAt?: number; branch?: string;
  runs?: { step: string; state?: string; output?: unknown }[]; findings?: FindingSeed[];
}

function setup() {
  const db: Db = openStore(':memory:');
  closers.push(() => db.close());
  for (const p of ['p1', 'p2']) db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(p, p, `/${p}`);
  db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 0)').run('h', JSON.stringify(WORKFLOW));
  let seq = 0;
  const run = (sessionId: string, step: string, state: string, output: unknown): string => {
    const id = `${sessionId}-r${String(++seq).padStart(6, '0')}`;
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, ended_at, output_json) VALUES (?, ?, ?, 1, 1, ?, 5, ?)")
      .run(id, sessionId, step, state, output === undefined ? null : typeof output === 'string' ? output : JSON.stringify(output));
    return id;
  };
  const finding = (sessionId: string, runId: string, f: FindingSeed): string => {
    const id = `${sessionId}-f${String(++seq).padStart(6, '0')}`;
    db.prepare(`INSERT INTO findings (id, session_id, fingerprint, file, line, severity, message, source, state, first_seen_run, last_seen_run, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'review', ?, ?, ?, 0, 0)`).run(id, sessionId, id, f.file ?? null, f.line ?? null, f.severity ?? 'major', f.message, f.state ?? 'open', runId, runId);
    return id;
  };
  const add = (id: string, s: Seed = {}): string => {
    db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, state_reason, workspace_json, created_at, updated_at, ended_at)
      VALUES (?, ?, ?, 'h', ?, ?, '{}', ?, ?, ?, 0, 0, ?)`)
      .run(id, ++seq, s.project === undefined ? 'p1' : s.project, s.title ?? `T ${id}`, s.request ?? null, s.state ?? 'succeeded', s.reason ?? null, s.branch ? JSON.stringify({ branch: s.branch }) : null, s.endedAt ?? 1);
    const runs = (s.runs ?? [{ step: 'code', output: {} }]).map((r) => run(id, r.step, r.state ?? 'passed', r.output));
    for (const f of s.findings ?? []) finding(id, runs[0] ?? '', f);
    return id;
  };
  const source = createEpisodeSource({ db });
  const load = async (projectId = 'p1'): Promise<MemoryUnit[]> => (await source.load({ ...REF, projectId })).map((u) => MemoryUnitSchema.parse(u));
  return { db, add, source, load, version: () => source.version(REF) };
}
const lines = (u: MemoryUnit | undefined): string[] => (u?.body ?? '').split('\n');

describe('service-memory — nguồn episodes (T-15-04, F15 R3)', () => {
  it('AC-15-12 (dữ liệu episode): hai session chạm token.ts có finding → mỗi session một unit đúng contract, đủ mục của R3', async () => {
    const { add, load, source, version } = setup();
    add('S1', {
      title: 'Sửa refresh', request: 'Sửa race\nkhi refresh', branch: 'aidev/mui/41-sua-loi-refresh',
      runs: [
        { step: 'code', output: { finalText: 'x', filesChanged: ['src/z.ts', TOKEN] } }, { step: 'kiem', state: 'failed', output: { results: [{ name: 'lint', status: 'failed' }] } },
        { step: 'code', output: { filesChanged: [TOKEN, 'src/a.ts'] } }, { step: 'kiem', output: { results: [{ name: 'lint', status: 'passed' }, { name: 'test', status: 'env_error' }] } },
        { step: 'pr', output: { kind: 'pr', url: 'https://u:p@git.example/o/r/pull/812?x=1', pushedSha: SHA } },
      ],
      findings: [{ file: TOKEN, line: 7, message: 'thiếu test race 2 tab', state: 'resolved' }],
    });
    add('S2', { state: 'failed', reason: 'step_failed', runs: [{ step: 'code', output: { filesChanged: [TOKEN] } }, { step: 'kiem', state: 'failed', output: { results: [{ name: 'test', status: 'failed' }] } }], findings: [{ file: TOKEN, message: 'thiếu test race' }] });
    const [s2, s1] = await load();
    expect(s1).toEqual({
      id: 'episode:S1', tier: 'episodic', scope: 'local', kind: 'episode', title: 'Sửa refresh', status: 'active', links: [],
      summary: 'aidev/mui/41-sua-loi-refresh sửa src/auth/token.ts và 2 file khác: finding "thiếu test race 2 tab" (đã xử lý)',
      body: [
        'Kết quả: thành công', 'Workflow: Implement', 'Yêu cầu: Sửa race khi refresh', 'PR: https://git.example/o/r/pull/812',
        'Finding (1):', '- [major] src/auth/token.ts:7: thiếu test race 2 tab (đã xử lý)',
        'Check (2):', '- test: lỗi môi trường', '- lint: đạt', 'File đã đổi (3):', '- src/auth/token.ts', '- src/a.ts', '- src/z.ts',
      ].join('\n'),
      paths: [TOKEN, 'src/a.ts', 'src/z.ts'], tags: [EPISODE_TAGS.finding],
      provenance: { source: 'episodes', version: await version(), sources: [{ session: 'S1', pr: 812 }] },
    });
    expect(s2).toMatchObject({ paths: [TOKEN], tags: [EPISODE_TAGS.finding, EPISODE_TAGS.checkFailed], provenance: { sources: [{ session: 'S2' }] } });
    expect(s2?.summary).toMatch(/^session #\d+ sửa src\/auth\/token\.ts: finding "thiếu test race" \(chưa xử lý\)$/);
    expect(lines(s2)).toEqual(expect.arrayContaining(['Kết quả: thất bại (step_failed)', '- test: trượt', '- [major] src/auth/token.ts: thiếu test race (chưa xử lý)']));
    expect([source.id, source.tier]).toEqual(['episodes', 'episodic']);
  });

  it('F10 R8b: bước tạo PR lỗi sau một lần đã đẩy → tóm tắt vẫn ghi PR đã đẩy; chưa đẩy lần nào thì không ghi PR', async () => {
    const { add, load } = setup();
    const blocked = { step: 'pr', state: 'failed', output: { pushBlocked: 'pr_not_open' } };
    add('S1', { runs: [{ step: 'pr', output: { kind: 'pr', url: 'https://git.example/o/r/pull/7', pushedSha: SHA } }, blocked] });
    add('S2', { runs: [blocked] });
    const [s2, s1] = await load();
    expect(s1?.provenance).toMatchObject({ sources: [{ session: 'S1', pr: 7 }] });
    expect(s1?.body).toContain('PR: https://git.example/o/r/pull/7');
    expect(s2?.body).not.toContain('PR:');
  });

  it('chỉ session đã kết thúc của đúng project: chat không project, project khác, session đang chạy / chờ / tạm dừng không lọt', async () => {
    const { add, load, source } = setup();
    for (const state of ['queued', 'running', 'waiting', 'paused']) add(`A-${state}`, { state });
    add('B1');
    add('B2', { state: 'cancelled' });
    add('C1', { project: 'p2' });
    add('C2', { project: null });
    expect((await load()).map((u) => u.id)).toEqual(['episode:B2', 'episode:B1']);
    expect((await load('p2')).map((u) => u.id)).toEqual(['episode:C1']);
    expect(await load('')).toEqual([]);
    expect(await source.version({ ...REF, projectId: 'p9' })).toBe(NO_STORE_VERSION);
  });

  it('F10 R20: session bắt đầu từ một PR không thành episode; session khác không đổi', async () => {
    const { db, add, load, version } = setup();
    add('P1');
    add('P2');
    const before = await version();
    db.prepare("UPDATE sessions SET workspace_pin_json = ? WHERE id = 'P1'").run(JSON.stringify({ fromPr: { number: 7 } }));
    db.prepare("UPDATE sessions SET workspace_pin_json = ? WHERE id = 'P2'").run(JSON.stringify({ baseBranch: 'main' }));
    expect((await load()).map((u) => u.id)).toEqual(['episode:P2']);
    expect(await version()).not.toBe(before);
  });

  it('AC-15-20 (episode), INV-12: khoá trong mọi trường chữ đều bị che, kể cả khoá nằm ở mép cắt hay bị tách bằng ký tự ẩn', async () => {
    const { add, load } = setup();
    const hidden = `${GHP.slice(0, 12)}\u200b${GHP.slice(12)}`;
    add('S1', {
      title: `T ${hidden}`, request: `${'x'.repeat(480)} ${GHP} hết`,
      runs: [
        { step: 'code', output: { filesChanged: [`src/${GHP}.ts`, 'src/ok.ts'] } }, { step: 'kiem', output: { results: [{ name: `c ${GHP}`, status: 'passed' }] } },
        { step: 'pr', output: { kind: 'compare', url: `https://git.example/${GHP}/compare`, pushedSha: SHA } },
      ],
      findings: [{ file: `src/${GHP}.ts`, message: `${'y'.repeat(85)} ${GHP}` }, { file: 'src/ok.ts', message: `${'y'.repeat(185)} ${hidden} ${'z'.repeat(300)}` }],
    });
    const [u] = await load();
    // Mảnh 4 ký tự đầu của khoá cũng không được còn lại sau khi cắt.
    expect(JSON.stringify(u)).not.toContain('ghp_');
    expect(u?.title).toBe('T [REDACTED]');
    // Bỏ ký tự ẩn không được nối khoá với chữ đứng trước, làm bộ che không nhận ra nữa.
    add('S2', { title: `x\u200b${['sk', 'abcdefghijklmnop'].join('-')}` });
    expect((await load())[0]?.title).toBe('x[REDACTED]');
    expect(lines(u).find((l) => l.startsWith('PR:'))).toBe('PR: chưa tạo, link so sánh https://git.example/[REDACTED]/compare');
    // Đường dẫn bị che thì bỏ, không sửa thành file khác; vẫn đếm.
    expect(u?.paths).toEqual(['src/ok.ts']);
    expect(lines(u)).toEqual(expect.arrayContaining(['File đã đổi (2):', '- … và 1 mục khác']));
  });

  it('bỏ ký tự điều khiển, màu ANSI và ký tự đảo chiều; mỗi trường một dòng; tiêu đề rỗng có tên thay', async () => {
    const { add, load } = setup();
    add('S1', { title: '\u202e\u0007', request: 'a\u0000b\u001b[31mđỏ\u001b[0m\r\n- [critical] giả\u2028mạo', findings: [{ message: 'dòng 1\ndòng 2', file: 'a\nb.ts' }] });
    const [u] = await load();
    expect(u?.title).toMatch(/^Session #\d+$/);
    expect(JSON.stringify(u)).not.toMatch(/\\u00|\p{Cf}|\u2028/u);
    expect(lines(u)).toEqual(['Kết quả: thành công', 'Workflow: Implement', 'Yêu cầu: abđỏ - [critical] giả mạo', 'Finding (1):', '- [major] dòng 1 dòng 2 (chưa xử lý)']);
  });

  it('mọi danh sách và cả unit có trần; số bị bỏ được ghi; file có finding và finding nặng, chưa xử lý được giữ', async () => {
    const { add, load } = setup();
    const files = Array.from({ length: 300 }, (_, i) => `src/${String(i).padStart(3, '0')}/${'d'.repeat(20)}.ts`);
    add('S1', {
      title: '認'.repeat(300), request: '証'.repeat(900),
      runs: [
        { step: 'code', output: { filesChanged: [...files, 'zz/cuoi.ts', `zz/${'l'.repeat(400)}.ts`] } },
        { step: 'kiem', state: 'failed', output: { results: [...Array.from({ length: 30 }, (_, i) => ({ name: `ok${i}`, status: 'passed' })), { name: 'hong', status: 'failed' }] } },
      ],
      findings: [
        { message: 'xong', severity: 'critical', state: 'resolved' }, { message: 'nhẹ', severity: 'info', state: 'marked_resolved' },
        ...Array.from({ length: 9 }, (_, i) => ({ message: `vừa ${i} ${'漢'.repeat(500)}`, severity: 'minor' })),
        { message: 'nặng', severity: 'critical', file: 'zz/cuoi.ts' }, { message: 'gộp', state: 'merged_into' },
      ],
    });
    const [u] = await load();
    const body = lines(u);
    expect([u?.title.length, u?.title.at(-1)]).toEqual([200, '…']);
    const request = body.find((l) => l.startsWith('Yêu cầu: ')) ?? '';
    expect(request.length - 'Yêu cầu: '.length).toBe(500);
    expect(u?.paths).toHaveLength(EPISODE_LIMITS.paths);
    expect(u?.paths.slice(0, 2)).toEqual(['zz/cuoi.ts', files[0]]);
    const found = body.filter((l) => /^- \[/.test(l));
    expect(found).toHaveLength(EPISODE_LIMITS.findings);
    expect(found[0]).toBe('- [critical] zz/cuoi.ts: nặng (chưa xử lý)');
    expect(found.every((l) => l.length <= 240)).toBe(true);
    expect(body).toEqual(expect.arrayContaining(['Finding (12):', '- … và 2 mục khác', 'Check (31):', '- hong: trượt', '- … và 11 mục khác']));
    expect(u?.body).not.toMatch(/xong|gộp/);
    expect(u?.tags).toContain(EPISODE_TAGS.checkFailed);
    expect(utf8Bytes(u?.body ?? '')).toBeLessThanOrEqual(EPISODE_LIMITS.bodyBytes);
    expect(u?.summary.length).toBeLessThanOrEqual(EPISODE_LIMITS.summaryChars);
  });

  it('đường dẫn dài: tổng `paths` và thân dừng ở trần byte, không cắt giữa đường dẫn', async () => {
    const { add, load } = setup();
    const files = Array.from({ length: 90 }, (_, i) => `${String(i).padStart(3, '0')}${'漢'.repeat(120)}`);
    add('S1', { runs: [{ step: 'code', output: { filesChanged: files } }], findings: Array.from({ length: 10 }, () => ({ message: '漢'.repeat(300), file: files[0] ?? null })) });
    const [u] = await load();
    expect(u?.paths).toEqual(files.slice(0, Math.floor(EPISODE_LIMITS.pathsBytes / (3 + 360 + 1))));
    expect(utf8Bytes(u?.body ?? '')).toBeLessThanOrEqual(EPISODE_LIMITS.bodyBytes);
    expect(lines(u).slice(-2)).toEqual([expect.stringMatching(/^- \[major\] 000漢{120}: 漢{199}… \(chưa xử lý\)$/), '… (cắt bớt)']);
  });

  it('tóm tắt một dòng có trần, không cắt đôi ký tự; finding agent tự nhận đã sửa vẫn là chưa xử lý', async () => {
    const { add, load } = setup();
    const file = `src/${'d'.repeat(280)}.ts`;
    add('S1', { title: '😀'.repeat(150), runs: [{ step: 'code', output: { filesChanged: ['a.ts'] } }], findings: [{ message: 'm'.repeat(300), state: 'marked_resolved' }] });
    add('S2', { runs: [{ step: 'code', output: { filesChanged: [file] } }], findings: [{ message: 'm'.repeat(300) }] });
    const [s2, s1] = await load();
    expect(s1?.title).toBe(`${'😀'.repeat(99)}…`);
    expect(s1?.summary).toMatch(/^session #\d+ sửa a\.ts: finding "m{99}…" \(chưa xử lý\)$/);
    expect(s2?.summary).toHaveLength(EPISODE_LIMITS.summaryChars);
  });

  it('AC-10-22: đã đẩy mà không suy được trang web của host → không ghi "không có remote"', async () => {
    const { add, load } = setup();
    add('S1', { runs: [{ step: 'pr', output: { kind: 'compare', via: 'link', pushedSha: SHA } }] });
    expect(lines((await load())[0]).find((l) => l.startsWith('PR:'))).toBe('PR: chưa tạo, branch đã đẩy');
  });

  it('dữ liệu hỏng ở một session không làm hỏng cả nguồn; bước không phải `check` không thành check; bước bỏ qua không che lần chạy trước', async () => {
    const { add, load, db } = setup();
    add('S1', { runs: [{ step: 'code', output: '{hỏng' }, { step: 'pr', output: '{hỏng' }, { step: 'kiem', output: '{hỏng' }] });
    add('S2', { runs: [{ step: 'code', output: { filesChanged: 'x', results: [{ name: 'gia', status: 'failed' }] } }, { step: 'kiem', output: { results: [3, 'abc', {}] } }] });
    add('S3', { findings: [{ message: 'nhầm', state: 'dismissed' }], runs: [{ step: 'code', output: { filesChanged: [7, 'a.ts'] } }, { step: 'kiem', output: { results: [{ name: 'lint', status: 'cancelled' }] } }, { step: 'kiem', state: 'skipped' }, { step: 'pr', output: { kind: 'pr', url: 'https://git.example/o/r/pull/1', pushedSha: SHA } }, { step: 'pr', output: { kind: 'local', pushedSha: SHA } }] });
    db.prepare("UPDATE sessions SET workspace_json = '{hỏng' WHERE id = 'S1'").run();
    const [s3, s2, s1] = await load();
    expect(lines(s1)).toEqual(['Kết quả: thành công', 'Workflow: Implement']);
    expect(s1).toMatchObject({ paths: [], tags: [] });
    expect(s1?.summary).toMatch(/^session #\d+ không đổi file$/);
    expect(lines(s2)).toEqual(['Kết quả: thành công', 'Workflow: Implement', 'Check (3):', '- ?: không rõ', '- ?: không rõ', '- ?: không rõ']);
    expect(lines(s3)).toEqual([
      'Kết quả: thành công', 'Workflow: Implement', 'PR: không có remote, chưa đẩy', 'Finding (1):', '- [major] nhầm (đã xử lý: dev bỏ qua)',
      'Check (1):', '- lint: đã huỷ', 'File đã đổi (1):', '- a.ts',
    ]);
  });

  it('version: có id session lớn nhất, đổi theo từng thay đổi mà riêng id không bắt được, không đổi khi nội dung giữ nguyên', async () => {
    const { add, db, version, load } = setup();
    expect(await version()).toBe(NO_STORE_VERSION);
    add('S1', { state: 'running', runs: [{ step: 'code', state: 'running' }] });
    add('S2', { findings: [{ message: 'm' }, { message: 'n' }] });
    const seen = [await version()];
    const changed = async (sql: string) => {
      db.exec(sql);
      const v = await version();
      expect(v, sql).toMatch(/^S2\.[0-9a-f]{32}$/);
      expect(seen, sql).not.toContain(v);
      seen.push(v);
      expect((await load()).every((u) => u.provenance.version === v)).toBe(true);
    };
    // Session cũ hơn kết thúc sau; đổi tên; chạy tiếp rồi kết thúc lại; bước đóng muộn sau khi huỷ; finding đổi sau khi kết thúc.
    await changed("UPDATE sessions SET state = 'failed', state_reason = 'step_failed' WHERE id = 'S1'");
    await changed("UPDATE sessions SET title = 'mới' WHERE id = 'S1'");
    await changed("UPDATE sessions SET state_reason = 'interrupted' WHERE id = 'S1'");
    await changed("UPDATE sessions SET state = 'cancelled' WHERE id = 'S1'");
    await changed("UPDATE sessions SET ended_at = 9 WHERE id = 'S1'");
    await changed("UPDATE step_runs SET state = 'cancelled' WHERE session_id = 'S1'");
    await changed("UPDATE step_runs SET ended_at = 9 WHERE session_id = 'S1'");
    await changed("UPDATE findings SET state = 'dismissed' WHERE message = 'm'");
    // Cùng số finding mỗi trạng thái, khác finding.
    await changed("UPDATE findings SET state = CASE state WHEN 'open' THEN 'dismissed' ELSE 'open' END");
    const last = await version();
    db.exec("UPDATE sessions SET archived = 1, pinned = 1, updated_at = 99, usage_json = '{}'");
    add('S0', { project: 'p2' });
    expect(await version()).toBe(last);
  });

  it('cùng dữ liệu → cùng kết quả ở hai DB; bản tải nhiều lượt trùng bản tải riêng', async () => {
    const [a, b] = [setup(), setup()];
    for (const { add } of [a, b]) for (let i = 0; i < 45; i++) add(`S${String(i).padStart(3, '0')}`, { runs: [{ step: 'code', output: { filesChanged: ['b.ts', 'a.ts'] } }], findings: [{ message: `m${i}` }] });
    const units = await a.load();
    expect(units).toHaveLength(45);
    expect(await a.load()).toEqual(units);
    expect(await b.load()).toEqual(units);
  });

  it('dữ liệu đổi giữa lúc tải: kết quả là của một thời điểm, khớp version; session chạy tiếp thì rời danh sách', async () => {
    const { add, db, version } = setup();
    for (let i = 0; i < 60; i++) add(`S${String(i).padStart(3, '0')}`);
    // Đổi ngay trước khi nguồn đọc một phiên (thứ tự đọc: S059 → S000), như lệnh khác chạy lúc nguồn nhường event loop.
    const before = new Map([
      ['S031', "UPDATE sessions SET title = 'tạm' WHERE id = 'S030'"],
      ['S029', "UPDATE sessions SET title = 'T S030' WHERE id = 'S030'"],
      ['S040', "UPDATE sessions SET title = 'mới' WHERE id IN ('S059', 'S000'); UPDATE sessions SET state = 'queued' WHERE id IN ('S010', 'S058')"],
    ]);
    const source = createEpisodeSource({ db: {
      prepare: (sql) => {
        const st = db.prepare(sql);
        return { run: (...a) => st.run(...a), all: (...a) => st.all(...a), iterate: (...a) => st.iterate(...a), get: (...a) => {
          const id = String(a.at(-1));
          const change = before.get(id);
          before.delete(id);
          if (change) db.exec(change);
          return st.get(...a);
        } };
      },
    } });
    const units = await source.load(REF);
    expect(units).toHaveLength(58);
    expect(units.map((u) => u.id)).not.toContain('episode:S058');
    expect(units.find((u) => u.id === 'episode:S030')?.title).toBe('T S030');
    expect(units.filter((u) => u.title === 'mới').map((u) => u.id)).toEqual(['episode:S059', 'episode:S000']);
    const v = await version();
    expect(units.every((u) => u.provenance.version === v)).toBe(true);
    expect(units).toEqual(await source.load(REF));
  });

  it('tải lại chỉ đọc session có mốc đổi; đổi qua lại giữa hai project không lẫn', async () => {
    const { add, db, load } = setup();
    for (const id of ['S1', 'S2', 'S3']) add(id);
    add('X1', { project: 'p2' });
    const read: unknown[] = [];
    const source = createEpisodeSource({ db: { prepare: (sql) => {
      const st = db.prepare(sql);
      return { run: (...a) => st.run(...a), all: (...a) => st.all(...a), iterate: (...a) => st.iterate(...a), get: (...a) => (a.length === 1 && read.push(a[0]), st.get(...a)) };
    } } });
    const ids = async (projectId: string) => (await source.load({ ...REF, projectId })).map((u) => u.id);
    await ids('p1');
    expect(read.splice(0)).toEqual(['S3', 'S2', 'S1']);
    db.exec("UPDATE sessions SET title = 'mới' WHERE id = 'S2'");
    add('S4');
    expect(await source.load(REF)).toEqual(await load());
    expect(read.splice(0)).toEqual(['S4', 'S2']);
    expect(await ids('p2')).toEqual(['episode:X1']);
    expect(await ids('p1')).toEqual(['episode:S4', 'episode:S3', 'episode:S2', 'episode:S1']);
  });

  it('kho lớn: chỉ lấy phần mới nhất, nhường event loop trong lúc tải, chỉ đọc DB', async () => {
    const { add, db } = setup();
    const total = EPISODE_LIMITS.episodes + 5;
    db.exec('BEGIN');
    for (let i = 0; i < total; i++) add(`S${String(i).padStart(5, '0')}`);
    db.exec('COMMIT');
    db.exec('PRAGMA query_only = ON');
    const source = createEpisodeSource({ db });
    let ticks = 0;
    let on = true;
    const tick = () => { ticks++; if (on) setImmediate(tick); };
    setImmediate(tick);
    const units = await source.load(REF);
    on = false;
    expect(units).toHaveLength(EPISODE_LIMITS.episodes);
    expect([units[0]?.id, units.at(-1)?.id]).toEqual([`episode:S0${total - 1}`, 'episode:S00005']);
    expect(ticks).toBeGreaterThanOrEqual(EPISODE_LIMITS.episodes / 20 - 1);
  });
});

describe('service-memory — episodes theo vòng đời thật của engine (T-15-04)', () => {
  it('đổi tên, bỏ qua / mở lại finding, lưu trữ, chạy tiếp qua lệnh của engine', async () => {
    const dir = path.join(tempHome('aidev resources '), WORKFLOWS_DIR);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'ket.yaml'), 'schema: aidev/workflow@1\nid: ket\ntitle: Kẹt\nsteps:\n  - id: review\n    uses: check\n    with: { checks: [unit] }\n');
    const ring: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
    const engine = startEngine({ aidevHome: tempHome(), keyring: ring, dbFile: ':memory:', workflowsDir: dir });
    closers.push(() => engine.close());
    const rt = runtimeOf(engine.services);
    if (!rt) throw new Error('chưa gắn runtime');
    let status: 'failed' | 'passed' = 'failed';
    // Bước thử thế chỗ `check`: danh mục chỉ nhận step type đã đăng ký (02 §3.8 quy tắc 2).
    const stuck: StepType = {
      id: 'check', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
      run: () => Promise.resolve(status === 'passed' ? { status, output: {} } : { status, reason: 'stuck', findings: [{ file: TOKEN, line: 1, severity: 'major', message: 'thiếu test race', source: 'review' }] }),
    };
    rt.steps = stepRegistry([...BUILTIN_STEP_TYPES.filter((t) => t.id !== 'check'), stuck]);
    const call = async (kind: 'query' | 'command', name: string, input: unknown) => {
      const r = (await engine.dispatch({ apiVersion: 1, id: name, kind, name, input } as never)) as { ok: boolean; output?: { session?: { id: string } }; error?: unknown };
      expect(r, name).toMatchObject({ ok: true });
      return r.output;
    };
    const sessionId = (await call('command', 'session.create', { workflowId: 'ket', request: 'sửa refresh' }))?.session?.id ?? '';
    const ended = (state: string) => vi.waitFor(async () => expect(await call('query', 'session.get', { sessionId })).toMatchObject({ state }), { timeout: 10_000, interval: 20 });
    await ended('failed');
    const { db } = engine.services;
    const source = createEpisodeSource({ db });
    const ref = { ...REF, projectId: '01JFZZZZZZZZZZZZZZZZZZZZZZ' };
    expect(await source.load(ref)).toEqual([]);
    // Session chưa nối git nên không tạo được trong project: gán project sau khi chạy.
    db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES (?, 'p1', '/p1', 0)").run(ref.projectId);
    db.prepare('UPDATE sessions SET project_id = ? WHERE id = ?').run(ref.projectId, sessionId);
    const versions = new Set<string>();
    const unit = async (): Promise<MemoryUnit | undefined> => {
      const [u] = await source.load(ref);
      versions.add(await source.version(ref));
      return u;
    };
    expect(lines(await unit())).toEqual(['Kết quả: thất bại (step_failed)', 'Workflow: Kẹt', 'Yêu cầu: sửa refresh', 'Finding (1):', `- [major] ${TOKEN}:1: thiếu test race (chưa xử lý)`]);
    await call('command', 'session.rename', { sessionId, title: 'Tên mới' });
    expect((await unit())?.title).toBe('Tên mới');
    const findingId = db.prepare('SELECT id FROM findings').get<{ id: string }>()?.id;
    await call('command', 'finding.dismiss', { findingId, reason: 'đã kiểm ở middleware rồi' });
    expect((await unit())?.summary).toContain('(đã xử lý: dev bỏ qua)');
    await call('command', 'finding.reopen', { findingId });
    expect((await unit())?.summary).toContain('(chưa xử lý)');
    expect(versions.size).toBe(4);
    await call('command', 'session.archive', { sessionId, archived: true });
    expect((await unit())?.id).toBe(`episode:${sessionId}`);
    expect(versions.size).toBe(4);
    status = 'passed';
    await call('command', 'session.resume', { sessionId });
    await ended('succeeded');
    expect(lines(await unit())).toEqual(expect.arrayContaining(['Kết quả: thành công', `- [major] ${TOKEN}:1: thiếu test race (đã xử lý)`]));
    expect(versions.size).toBe(5);
  });
});

describe('service-memory — nguồn personal (T-15-04, F15 R4)', () => {
  function personal() {
    const { db } = setup();
    const add = (id: string, project: string | null, o: { title?: string; summary?: string | null; body?: string | null; tags?: string | null; paths?: string | null } = {}) =>
      db.prepare('INSERT INTO personal_memory (id, project_id, title, summary, body, tags_json, paths_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)')
        .run(id, project, o.title ?? 'T', o.summary ?? null, o.body ?? null, o.tags ?? null, o.paths ?? null);
    const source = createPersonalSource({ db });
    const load = async (projectId = 'p1') => (await source.load({ ...REF, projectId })).map((u) => MemoryUnitSchema.parse(u));
    return { db, add, source, load, version: (projectId = 'p1') => source.version({ ...REF, projectId }) };
  }

  it('mục của project và của mọi project, mới nhất trước, đúng contract; không lấy mục của project khác', async () => {
    const { add, load, source, version } = personal();
    add('12', 'p1', { title: 'Test auth', summary: 'Cần AUTH_MOCK=1', body: 'Dòng 1\r\nDòng 2\n', tags: '["auth", " ", 3]', paths: '["src/auth/**", "a\\nb"]' });
    add('13', null);
    add('14', 'p2');
    expect(await load()).toEqual([
      { id: 'ca-nhan:13', tier: 'semantic', scope: 'personal', kind: 'domain', title: 'T', summary: '', body: '', paths: [], tags: [], links: [], status: 'active', provenance: { source: 'personal', version: await version() } },
      {
        id: 'ca-nhan:12', tier: 'semantic', scope: 'personal', kind: 'domain', title: 'Test auth', summary: 'Cần AUTH_MOCK=1', body: 'Dòng 1\nDòng 2',
        paths: ['src/auth/**'], tags: ['auth'], links: [], status: 'active', provenance: { source: 'personal', version: await version() },
      },
    ]);
    expect((await load('p2')).map((u) => u.id)).toEqual(['ca-nhan:14', 'ca-nhan:13']);
    expect([source.id, source.tier]).toEqual(['personal', 'semantic']);
  });

  it('AC-15-20 (memory cá nhân), INV-12: che khoá trước khi cắt; mỗi trường theo giới hạn R15; JSON hỏng thành danh sách rỗng', async () => {
    const { add, load } = personal();
    add('1', 'p1', {
      title: `${'t'.repeat(70)} ${GHP}`, summary: `${'s'.repeat(190)} ${GHP}\nhai`, body: `${'漢'.repeat(675)} ${GHP}\n\u202e${'x'.repeat(500)}`,
      tags: JSON.stringify([GHP, ...Array.from({ length: 12 }, (_, i) => `t${i}`)]), paths: JSON.stringify([GHP, ...Array.from({ length: 25 }, (_, i) => `p${i}/**`)]),
    });
    add('2', 'p1', { title: '\u200b', tags: '{', paths: '{"a": 1}' });
    const [two, one] = await load();
    expect(JSON.stringify(one)).not.toMatch(/ghp_|\u202e/);
    expect([one?.title.length, one?.summary.length, utf8Bytes(one?.body ?? '')]).toEqual([80, 200, 2048]);
    expect([one?.tags.length, one?.tags[0], one?.paths.length, one?.paths[0]]).toEqual([10, '[REDACTED]', 20, 'p0/**']);
    add('3', 'p1', { body: '漢'.repeat(700) });
    expect((await load())[0]?.body).toBe('漢'.repeat(682));
    expect(two).toMatchObject({ title: 'ca-nhan:2', tags: [], paths: [] });
  });

  it('version đổi khi nội dung đổi, kể cả khi `updated_at` giữ nguyên; mục của project khác không ảnh hưởng', async () => {
    const { add, db, version } = personal();
    expect(await version()).toBe(NO_STORE_VERSION);
    add('1', 'p1', { body: 'a' });
    const seen = [await version()];
    for (const set of ["title = 'x'", "summary = 'x'", "body = 'b'", `tags_json = '["x"]'`, `paths_json = '["x"]'`]) {
      db.exec(`UPDATE personal_memory SET ${set} WHERE id = '1'`);
      expect(seen, set).not.toContain(await version());
      seen.push(await version());
    }
    add('2', 'p2');
    expect(await version()).toBe(seen.at(-1));
    db.exec("DELETE FROM personal_memory WHERE id = '1'");
    expect(await version()).toBe(NO_STORE_VERSION);
  });

  it('bộ che nằm trong version của cả hai nguồn: đổi `redact.ts` thì tăng `FORMAT` của chúng rồi cập nhật hai giá trị này', async () => {
    const own = personal();
    own.add('1', 'p1', { body: 'a' });
    const ended = setup();
    ended.add('S1');
    expect([await own.version(), await ended.version()]).toEqual(['aef7c47682e3311ed54592080667b6c0', 'S1.deb5742d3230dd94805bd82a14871ed5']);
  });

  it('có trần số mục, giữ mục mới nhất', async () => {
    const { add, load } = personal();
    for (let i = 0; i <= PERSONAL_MAX; i++) add(String(i).padStart(4, '0'), 'p1');
    const units = await load();
    expect([units.length, units[0]?.id, units.at(-1)?.id]).toEqual([PERSONAL_MAX, `ca-nhan:0${PERSONAL_MAX}`, 'ca-nhan:0001']);
  });
});
