// T-17-32: những gì không được rời máy (F17 R30, R31; INV-23): quét từng byte trạm giữ trên đĩa sau khi chạy thẻ thật, và xem môi trường
// của agent. Ca nào cũng kiểm một chữ được phép có ở trạm, để biết phép quét còn tìm thấy.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { NEWS, NO_AGENT, PR_URL, SLOW, stationBytes, team } from './agents.ts';

/** Ghép lúc chạy, để mã nguồn không có chuỗi nào giống khoá thật. */
const KEYS = [
  ['ghp', 'Mau0Yeu0Cau0'.repeat(3)], ['sk-ant', 'Mau1Binh1Luan1'.repeat(3)], ['github_pat', 'Mau2Tieu2De2'.repeat(3)], ['xoxb', 'Mau3Sprint3'.repeat(3)],
  ['ghs', 'Mau4Loi4Phien4'.repeat(3)],
].map(([head, body]) => ({ body: String(body), key: `${head}${head === 'sk-ant' || head === 'xoxb' ? '-' : '_'}${body}` }));
const [inRequest, inComment, inTitle, inSprint, inError] = KEYS.map((k) => k.key);

const found = (bytes: Buffer, texts: readonly string[]): string[] => texts.filter((t) => bytes.includes(t));

it.skipIf(NO_AGENT)('AC-17-14: khoá mẫu trong tiêu đề, yêu cầu, điều kiện xong, bình luận, mục tiêu sprint và lỗi session → trạm không giữ khoá nào', async () => {
  const { station, a, desk, ready } = await team();
  const b = await desk({ agent: () => ({ fail: `MOC-LOI-AGENT ${inError}` }) });
  const id = await ready([b], { title: `MOC-TIEU-DE ${inTitle}`, request: `MOC-YEU-CAU ${inRequest}`, criteria: [`MOC-DIEU-KIEN ${inRequest}`] });
  await b.run('card.comment', { cardId: id, text: `MOC-BINH-LUAN ${inComment}` });
  const sprint = (await a.app.query<{ board: { sprints: { id: string }[] } }>('board.get', { projectId: a.projectId })).board.sprints[0];
  await b.accept();
  const sessionId = await b.start(id);
  expect(await b.stopsAt(sessionId)).toBe('failed');
  // Lỗi có ở máy chạy agent, nên ca này thật sự có khoá để lọt.
  expect(b.turns.length).toBeGreaterThan(0);
  await expect.poll(async () => (await a.card(id))?.card.blocked, NEWS).not.toBeNull();
  await a.run('sprint.close', {
    sprintId: sprint?.id, toBacklog: [], toNext: [id], next: { name: 'Sprint 2', goal: `MOC-SPRINT ${inSprint}`, startsOn: '2026-01-19', endsOn: '2026-01-30' },
  });
  await station.stop();

  const bytes = stationBytes(station);
  expect(found(bytes, ['MOC-TIEU-DE', 'MOC-YEU-CAU', 'MOC-DIEU-KIEN', 'MOC-BINH-LUAN', 'MOC-SPRINT'])).toHaveLength(5);
  expect(found(bytes, KEYS.map((k) => k.body))).toEqual([]);
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-15: chạy một thẻ tới lúc có PR rồi quét trạm → không có mã nguồn, nội dung thay đổi, hội thoại hay đường dẫn trên máy', async () => {
  const { station, desk, ready } = await team();
  const b = await desk({
    files: { 'nguon.ts': "export const nguon = 'MOC-MA-NGUON';\n" },
    agent: ({ step }) => ({
      text: step === 'plan' ? 'MOC-LOI-PLAN' : 'MOC-LOI-CODE',
      tools: [
        { type: 'tool_call', id: `t-${step}`, name: 'Read', input: { file_path: 'MOC-DAU-VAO-TOOL' } },
        { type: 'tool_result', id: `t-${step}`, ok: true, summary: 'MOC-KET-QUA-TOOL' },
      ],
      ...(step === 'code' && { files: { 'nut.ts': "export const nut = 'MOC-THAY-DOI';\n" } }),
    }),
  });
  const id = await ready([b], { request: 'MOC-YEU-CAU' });
  await b.accept();
  const sessionId = await b.start(id);
  expect(await b.approve(sessionId, 'approve')).toBe('succeeded');
  // Kết quả đã tới trạm rồi mới quét.
  await b.sees(id, { state: 'review', prUrl: PR_URL });
  const { ws } = b.app.engine().services.db.prepare('SELECT workspace_json AS ws FROM sessions WHERE id = ?').get<{ ws: string }>(sessionId) ?? { ws: '{}' };
  const worktree = (JSON.parse(ws) as { path: string }).path;
  expect(fs.readFileSync(path.join(worktree, 'nut.ts'), 'utf8')).toContain('MOC-THAY-DOI');
  await station.stop();

  const bytes = stationBytes(station);
  expect(found(bytes, ['MOC-YEU-CAU'])).toEqual(['MOC-YEU-CAU']);
  const kept = ['MOC-MA-NGUON', 'MOC-THAY-DOI', 'MOC-LOI-PLAN', 'MOC-LOI-CODE', 'MOC-DAU-VAO-TOOL', 'MOC-KET-QUA-TOOL', 'nguon.ts', 'nut.ts'];
  expect(found(bytes, [...kept, path.basename(path.dirname(worktree)), path.basename(worktree)])).toEqual([]);
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-16: agent in toàn bộ môi trường và mọi thứ nó được đưa → không có khoá trạm', async () => {
  const seen: { env: Record<string, string | undefined>; all: string }[] = [];
  const { desk, ready } = await team();
  const b = await desk({
    claude: {
      query: ({ prompt, options }) => {
        const said = async function* () {
          const asked: unknown[] = [];
          if (typeof prompt === 'string') asked.push(prompt);
          else for await (const message of prompt) { asked.push(message); break; }
          seen.push({ env: { ...options?.env }, all: JSON.stringify([asked, options]) });
          fs.writeFileSync(path.join(options?.cwd ?? '', 'moi-truong.txt'), 'x');
          yield { type: 'result', subtype: 'success', is_error: false, result: 'xong', session_id: 's', uuid: 'u', errors: [], usage: { input_tokens: 1, output_tokens: 1 } } as never;
        };
        return Object.assign(said(), { close: () => undefined }) as never;
      },
    },
  });
  const key = b.app.key() ?? '';
  expect(key).toMatch(/^aidst_/);
  const id = await ready([b]);
  await b.accept();
  await b.stopsAt(await b.start(id));

  const turns = seen.filter((s) => s.all.includes('Thêm nút xuất'));
  expect(turns.length).toBeGreaterThan(0);
  for (const { env, all } of turns) {
    expect(Object.keys(env).map((k) => k.toUpperCase())).toContain('PATH');
    expect(all).not.toContain(key);
    expect(all).not.toContain('aidst_');
  }
  // Tiến trình của engine cũng không mang khoá trong môi trường, nên lệnh nào nó mở ra cũng không có.
  expect(JSON.stringify(process.env)).not.toContain(key);
}, SLOW);
