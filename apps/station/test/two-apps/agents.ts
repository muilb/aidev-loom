// Máy chạy agent giả cho test mức 0 (F17: T-17-32), nối thêm vào bộ dựng ở `office.ts`. Trạm, engine, git, workflow `implement` và cổng
// duyệt là thật; chỉ câu trả lời của agent và `gh` là giả.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiOutput, CardDraft } from '@aidev/contracts';
import { builtInWorkflowsDir, createProviders, defaultEngineGit, type EngineGit, runningAgentStep } from '@aidev/engine-host';
import { listDevices } from '@aidev/station-board';
import { expect } from 'vitest';
import { tempPath } from '../setup/temp.ts';
import { type App, openApp, openStation, type Station, stationProject } from './office.ts';

type ProviderOptions = Parameters<typeof createProviders>[0];
type Script = NonNullable<ProviderOptions['fakeScript']>;
type AgentInput = Parameters<Script>[0];
type AgentEvent = Extract<ReturnType<Script>[number], { kind: 'event' }>['event'];
type Board = ApiOutput<'board.get'>;

/** Engine chỉ tìm git theo kiểu Windows, và không có git thì không chạy được agent trên project. */
export const NO_AGENT = process.platform !== 'win32';
const STOPPED = new Set(['succeeded', 'failed', 'cancelled']);
/** Đủ cho một phiên `implement` trên máy chậm. */
export const SLOW = 120_000;
/** Mỗi thẻ chỉ báo tiến độ 5 giây một lần (R18), nên tin có thể tới trễ chừng đó. */
export const NEWS = { timeout: 20_000 };

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Repo có remote cục bộ (trừ khi `remote` là false) và check `unit` luôn đạt; `files` ghi thêm vào commit đầu. */
function makeRepo(files: Record<string, string>, remote: boolean): string {
  const root = tempPath('kho');
  const repo = path.join(root, 'web');
  fs.mkdirSync(path.join(repo, '.aidev'), { recursive: true });
  git(root, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
  git(repo, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Dev'], ['user.email', 'dev@example.invalid']]) git(repo, 'config', String(key), String(value));
  fs.writeFileSync(path.join(repo, '.aidev', 'checks.yaml'), 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n');
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), text);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'một');
  if (!remote) return repo;
  git(repo, 'remote', 'add', 'origin', path.join(root, 'remote.git'));
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  return repo;
}

/** Đăng nhập Claude giả ở thư mục tạm: test không đọc thư mục người dùng thật, nên chạy như nhau ở máy đã và chưa đăng nhập. */
function fakeLogin(): { homeDir: string; env: NodeJS.ProcessEnv } {
  const homeDir = tempPath('nguoi-dung');
  fs.mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(homeDir, '.claude', '.credentials.json'), '{}');
  return { homeDir, env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(claude|anthropic)_/i.test(name))) };
}

export const PR_URL = 'https://git.example.test/nhom/web/pull/1';
/** `gh` giả của một máy: đã đăng nhập; mỗi lần tạo PR trả địa chỉ kế tiếp, lần đầu là `PR_URL`. */
function fakeGh(): NonNullable<EngineGit['gh']> {
  let made = 0;
  const answer = ([area, verb]: readonly string[]): string => {
    if (area === 'api') return 'dev-a\n';
    return area === 'pr' && verb === 'create' ? `${PR_URL.replace(/1$/, String(++made))}\n` : '';
  };
  return { run: (_cwd, args) => Promise.resolve({ outcome: 'exited', exitCode: 0, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', stdout: answer(args) }) };
}

/** Một lượt của agent: bước đang chạy, và đúng những gì engine đưa cho agent. */
export interface Turn { step: string; prompt: string; cwd: string }
/** `until`: lượt đứng chờ tới khi đúng; `tools` phát trước `text`; `tokens`: số token vào của lượt; `fail`: lượt hỏng với thông báo này. */
export interface Answer { until?: () => boolean; text?: string; structured?: unknown; tools?: AgentEvent[]; files?: Record<string, string>; tokens?: number; fail?: string }

export interface DeskOptions {
  /** Vắng: mọi lượt trả lời `xong`, và bước `code` sửa một file. */
  agent?: (turn: Turn) => Answer;
  files?: Record<string, string>;
  /** `false`: repo không có remote, nên engine không tạo được PR. */
  remote?: boolean;
  /** Người dùng máy này. */
  name?: string;
  /** Phần sửa thêm ở Settings › Trạm. Mặc định mức 0: máy không tự lấy thẻ (cài đặt gốc của app là mức 1). */
  board?: { level?: 0 | 1; maxSessions?: number; dailyTokens?: number };
  /** Dùng `provider-claude` thật với SDK giả này, thay cho agent giả. */
  claude?: ProviderOptions['claude'];
  /** Link của PR bài học; trả null là đẩy được nhưng chưa có PR. Vắng: luôn là `PR_URL`. */
  lessonPr?: () => string | null;
}

/** Trạm có một project, An (không chạy agent) đã mở sprint. */
export async function team() {
  const station = await openStation();
  const shared = stationProject(station, 'WEB', null);
  const an = openApp('An');
  await an.join(station);
  const a = seat(an, an.addProject('web', null, shared));
  await a.run('sprint.open', { sprint: { name: 'Sprint 1', goal: '', startsOn: '2026-01-05', endsOn: '2026-01-16' } });

  /** Một máy của Bình (hoặc `name`): agent chạy được, project đã tin cậy và ghép với trạm. Gọi hai lần cùng tên là hai máy của cùng một người. */
  async function desk({ agent = () => ({}), files = {}, remote = true, name = 'Bình', board = {}, claude, lessonPr = () => PR_URL }: DeskOptions = {}): Promise<Seat> {
    const turns: Turn[] = [];
    const fakeScript: Script = (input) => {
      const turn = { step: runningAgentStep(app.engine().services.db, input.cwd)?.stepId ?? '?', prompt: input.prompt, cwd: input.cwd };
      turns.push(turn);
      const answer = agent(turn);
      const changed = answer.files ?? (turn.step === 'code' ? { 'nut.ts': 'export const nut = 1;\n' } : {});
      for (const [name, text] of Object.entries(changed)) fs.writeFileSync(path.join(input.cwd, name), text);
      return events(input, answer);
    };
    const common = { resourcesPath: '', isPackaged: false };
    const providers = await createProviders(claude ? { ...common, e2e: false, claude: { ...fakeLogin(), ...claude } } : { ...common, e2e: true, fakeOnly: true, fakeScript });
    const errors: unknown[] = [];
    const real = defaultEngineGit(tempPath('git'), (e) => errors.push(e));
    if (!real) throw new Error(`không có git: ${errors.map(String).join('; ')}`);
    // PR bài học đi qua `workspace`, vốn giữ `gh` thật của máy: thay đúng bước đó.
    const workspace = { ...real.workspace, createPr: () => { const url = lessonPr(); return Promise.resolve(url === null ? { kind: 'compare' as const } : { kind: 'pr' as const, url }); } } as NonNullable<EngineGit['workspace']>;
    const app: App = openApp(name, { engine: { providers, git: { ...real, gh: fakeGh(), workspace }, workflowsDir: builtInWorkflowsDir(common) } });
    const chain = [claude ? { provider: 'claude', model: 'haiku' } : { provider: 'fake', model: 'fake-large' }];
    await app.command('settings.update', { board: { level: 0, ...board }, agents: { roles: { planner: { chain }, implementer: { chain } } } });
    await app.join(station);
    const { project, trust } = await app.command<{ project: { id: string }; trust: { configSha: string; commandsHash: string } }>('project.register', { path: makeRepo(files, remote) });
    await app.command('project.trust', { projectId: project.id, configSha: trust.configSha, commandsHash: trust.commandsHash });
    app.engine().services.db.prepare("UPDATE projects SET settings_json = json_set(settings_json, '$.settings', json_object('board', json_object('stationProjectId', ?))) WHERE id = ?").run(shared, project.id);
    return { ...seat(app, project.id), turns };
  }

  /** An tạo thẻ giao Bình, đưa sang "Sẵn sàng"; chờ tới khi mọi `desks` thấy. */
  async function ready(desks: readonly Seat[], draft: Partial<CardDraft> = {}): Promise<string> {
    const assigneeId = listDevices(station.db()).find((d) => d.memberName === 'Bình')?.memberId ?? '';
    const card: CardDraft = { title: 'Nút xuất', request: 'Thêm nút xuất', criteria: ['Có nút'], workflow: 'implement', size: 'S', mode: 'agent', assigneeId, ...draft };
    const { id } = await a.run<{ id: string }>('card.save', { draft: card });
    await a.sees(id, { state: 'backlog' });
    await a.run('card.move', { cardId: id, expectedRev: await a.rev(id), to: 'ready' });
    for (const who of [a, ...desks]) await who.sees(id, { state: 'ready' });
    return id;
  }
  return { station, a, desk, ready };
}

function events(input: AgentInput, { until, text = 'xong', structured, tools = [], tokens = 10, fail }: Answer): ReturnType<Script> {
  if (fail !== undefined) return [{ kind: 'fail', message: fail }];
  const said: AgentEvent[] = [
    ...tools, { type: 'text', text }, { type: 'usage', scope: 'call', input: tokens, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: text, ...(structured !== undefined && { structured }) },
  ];
  return [...(until ? [{ kind: 'until' as const, ready: until }] : []), ...said.map((event) => ({ kind: 'event' as const, event }))];
}

/** Việc một người làm trên bảng, ở máy của họ. */
function seat(app: App, projectId: string) {
  const one = <T>(sql: string, id: string) => app.engine().services.db.prepare(sql).get<T>(id);
  const board = () => app.query<Board>('board.get', { projectId });
  const card = async (cardId: string) => (await board()).board?.cards.find((c) => c.card.id === cardId);
  const rev = async (cardId: string): Promise<number> => (await card(cardId))?.card.rev ?? 0;
  const run = <T>(name: string, input: object) => app.command<T>(`board.${name}`, { projectId, ...input });
  const state = (sessionId: string): string => one<{ state: string }>('SELECT state FROM sessions WHERE id = ?', sessionId)?.state ?? '';
  const pending = (sessionId: string) =>
    one<{ id: string; step: string }>("SELECT a.id, r.step_id AS step FROM approvals a JOIN step_runs r ON r.id = a.step_run_id WHERE a.session_id = ? AND a.state = 'pending'", sessionId);
  /** Chờ session dừng ở một bước duyệt hoặc kết thúc; trả tên bước hoặc trạng thái cuối. */
  async function stopsAt(sessionId: string): Promise<string> {
    await expect.poll(() => pending(sessionId) !== undefined || STOPPED.has(state(sessionId)), { timeout: SLOW }).toBe(true);
    return pending(sessionId)?.step ?? state(sessionId);
  }
  return {
    app, projectId, card, rev, run, stopsAt, turns: [] as Turn[],
    refused: (name: string, input: object) => app.refused('command', `board.${name}`, { projectId, ...input }),
    sees: (cardId: string, expected: object) => expect.poll(async () => (await card(cardId))?.card, NEWS).toMatchObject(expected),
    needsPrLink: async (cardId: string) => (await board()).local.find((l) => l.cardId === cardId)?.needsPrLink,
    accepted: async (cardId: string) => (await board()).local.find((l) => l.cardId === cardId)?.accept,
    sessions: () => app.engine().services.db.prepare('SELECT count(*) AS n FROM sessions').get<{ n: number }>()?.n,
    /** Mở màn nhận rồi nhận đúng những gì đã hiện, hoặc chỉ các thẻ `only`; trả các mục đã nhận. Lần sửa thì chọn mở PR mới (F17 R23c). */
    async accept(only?: readonly string[]) {
      const shown = (await app.query<ApiOutput<'board.acceptPreview'>>('board.acceptPreview', { projectId })).items;
      const items = shown.filter((i) => only?.includes(i.cardId) ?? true);
      expect(items.map((i) => i.blocked)).toEqual(items.map(() => null));
      const sent = items.map(({ cardId, contentHash, fromBase, workflow, pr }) => ({ cardId, contentHash, fromBase, workflow, pr: pr && { target: 'new_pr', headSha: null } }));
      expect(await run('card.accept', { items: sent })).toEqual({ accepted: items.map((i) => i.cardId), changed: [] });
      return items;
    },
    start: async (cardId: string) => (await run<{ sessionId: string }>('card.start', { cardId, expectedRev: await rev(cardId) })).sessionId,
    /** Duyệt lần lượt đúng các bước này, rồi trả chỗ dừng kế tiếp. */
    async approve(sessionId: string, ...steps: string[]): Promise<string> {
      for (const step of steps) {
        expect([await stopsAt(sessionId), app.errors.map(String)]).toEqual([step, []]);
        await app.command('approval.decide', { approvalId: pending(sessionId)?.id, decision: 'approve' });
      }
      return stopsAt(sessionId);
    },
    /** Từ chối ở bước duyệt đang chờ, rồi trả trạng thái cuối. */
    async reject(sessionId: string, comment: string): Promise<string> {
      await stopsAt(sessionId);
      await app.command('approval.decide', { approvalId: pending(sessionId)?.id, decision: 'reject', comment });
      return stopsAt(sessionId);
    },
  };
}
export type Seat = ReturnType<typeof seat>;

/** Mọi byte trạm giữ trên đĩa, kể cả phần chưa gộp vào file chính. */
export function stationBytes(station: Station): Buffer {
  const files = fs.readdirSync(station.dir, { withFileTypes: true, recursive: true }).filter((f) => f.isFile());
  return Buffer.concat(files.map((f) => fs.readFileSync(path.join(f.parentPath, f.name))));
}
