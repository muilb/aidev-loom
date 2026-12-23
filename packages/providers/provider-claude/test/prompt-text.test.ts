// F04 R4, F06 R1: prompt gửi nguyên chữ, không tự đính kèm file. Chạy Claude Code thật (bản SDK ghim) với model giả trên máy, để nâng SDK
// mà cách đọc prompt đổi thì biết. Mỗi file mẫu mang một dấu riêng: dấu có trong request = nội dung file đã được gửi kèm.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { AgentRunInput } from '@aidev/contracts';
import { runTurn } from '@aidev/provider-testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLAUDE_FIXED_ENV, withFixedEnv } from '../src/fixed-env.ts';
import { type ClaudeProviderOptions, type ClaudeQueryFn, createClaudeProvider } from '../src/index.ts';
import { type FakeModel, fakeModel } from './fake-model.ts';
import { loadFixture, replayQuery } from './replay-query.ts';

const WIN = process.platform === 'win32';
const TIMEOUT = 180_000;
let root = '';
let cwd = '';
let plugin = '';
let model: FakeModel;
/** Tên cách viết → [chữ trong prompt, dấu của file]. */
let forms: Record<string, [string, string]> = {};

beforeAll(async () => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-prompt-')));
  const put = (rel: string, body: string): string => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };
  cwd = path.dirname(put('du-an/a.ts', 'DAU-A'));
  const b = put('du-an/src/b.ts', 'DAU-B');
  const c = put('khac/c.txt', 'DAU-C');
  const d = put('khac/co cach.txt', 'DAU-D');
  put('khac/e.txt', 'DAU-E');
  put('home/f.txt', 'DAU-F');
  plugin = path.join(root, 'plugin');
  put('plugin/.claude-plugin/plugin.json', '{"name":"repo","version":"0.0.0","description":"x"}');
  put('plugin/commands/doc.md', `LENH-CHAY đọc @a.ts @${c} với $ARGUMENTS`);
  put('plugin/skills/xem/SKILL.md', `---\nname: xem\ndescription: MO-TA-SKILL\n---\nSKILL-CHAY đọc @${c}`);
  const slash = (p: string) => p.replaceAll('\\', '/');
  forms = {
    'tương đối': ['@a.ts', 'DAU-A'], 'tương đối có thư mục': ['@src/b.ts', 'DAU-B'], 'tuyệt đối': [`@${c}`, 'DAU-C'], 'có nháy': [`@"${d}"`, 'DAU-D'],
    'lên thư mục cha': ['@../khac/e.txt', 'DAU-E'], 'thư mục home': ['@~/f.txt', 'DAU-F'],
    ...(WIN ? { 'dấu \\ tương đối': ['@src\\b.ts', 'DAU-B'], 'ổ đĩa, dấu /': [`@${slash(c)}`, 'DAU-C'], 'ổ đĩa chữ thường': [`@${b[0]?.toLowerCase()}${b.slice(1)}`, 'DAU-B'], 'có nháy, dấu /': [`@"${slash(d)}"`, 'DAU-D'] } : {}),
  } as typeof forms;
  model = await fakeModel();
}, TIMEOUT);

afterAll(async () => {
  await model.close();
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) {
    // Windows có thể còn khoá thư mục làm việc ngay sau lượt cuối (review #235): không che kết quả của ca test.
    console.warn(`không dọn được ${root}: ${e instanceof Error ? e.message : String(e)}`);
  }
});

/** Một lượt qua provider thật; `over.env` = env của máy, `query` chen giữa provider và SDK. */
async function turn(prompt: string, over: Partial<AgentRunInput> = {}, opts: ClaudeProviderOptions = {}) {
  model.requests.length = 0;
  const home = path.join(root, 'home');
  const provider = createClaudeProvider({
    homeDir: home,
    env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL: model.url, NO_PROXY: '127.0.0.1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    envAllow: ['ANTHROPIC_BASE_URL', 'NO_PROXY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'], ...opts,
  });
  const { events } = await runTurn(provider, { cwd, prompt, model: 'claude-haiku-5-5', profile: 'read-only', persistSession: true, limits: { maxTurns: 3, timeoutMin: 2 }, ...over });
  const last = events.at(-1);
  if (last?.type !== 'done') throw new Error(`lượt không xong: ${JSON.stringify(last)}`);
  const texts = model.requests.flatMap((r) => r.messages.flatMap((m) => (typeof m.content === 'string' ? [m.content] : m.content.map((c) => c.text ?? JSON.stringify(c)))));
  const marks = [...new Set(texts.join('\n').match(/DAU-[A-Z]/g) ?? [])].sort();
  return { events, texts, marks, session: last.sdkSessionId };
}

/** Bỏ biến cố định ngay trước SDK: hành vi mặc định của CLI. */
const withoutFixed: ClaudeQueryFn = ({ prompt, options }) => {
  const env = Object.fromEntries(Object.entries(options?.env ?? {}).filter(([k]) => !(k in CLAUDE_FIXED_ENV)));
  return sdkQuery({ prompt, options: { ...options, env } });
};

describe('provider-claude — prompt gửi nguyên chữ (Claude Code bản ghim, model giả)', () => {
  it('đối chứng: không có biến cố định thì CLI tự đính kèm, nên các ca dưới đo đúng thứ cần đo', { timeout: TIMEOUT }, async () => {
    const attached: string[] = [];
    for (const [name, [text, mark]] of Object.entries(forms)) if ((await turn(`xem ${text}`, {}, { query: withoutFixed })).marks.includes(mark)) attached.push(name);
    const command = (await turn('/repo:doc x', { plugin: { path: plugin } }, { query: withoutFixed })).marks;
    console.info(`prompt-text đối chứng (${process.platform}): ${attached.join(', ')}; trong file lệnh: ${command.join(', ')}`);
    expect(attached).toContain('tương đối');
    expect(command).toContain('DAU-A');
  });

  it('F04 R4: lượt đầu và lượt tiếp theo gửi đúng chữ của prompt, không kèm nội dung file nào, mọi cách viết đường dẫn', { timeout: TIMEOUT }, async () => {
    const all = Object.values(forms).map(([text]) => text).join(' ');
    const prompt = `xem ${all}\n${all}\n<data source="steps.a.output">\n${all}\n</data>`;
    const first = await turn(prompt);
    expect(first.marks).toEqual([]);
    expect(first.texts).toContain(prompt);
    const next = await turn(`tiếp ${all}`, { resumeSessionId: first.session });
    expect(next.marks).toEqual([]);
    expect(next.texts).toEqual(expect.arrayContaining([prompt, `tiếp ${all}`]));
  });

  it('F06 R2b: lệnh, tham số của lệnh và skill gọi bằng `/` vẫn chạy, chữ của chúng cũng không kèm nội dung file; skill vẫn được liệt kê', { timeout: TIMEOUT }, async () => {
    const [quoted, plain] = [forms['có nháy']?.[0] ?? '', forms['tương đối']?.[0] ?? ''];
    const command = await turn(`/repo:doc ${quoted} ${plain}`, { plugin: { path: plugin } });
    expect(command.texts.join('\n')).toContain('LENH-CHAY');
    expect(command.marks).toEqual([]);
    const skill = await turn('/repo:xem', { plugin: { path: plugin }, skills: 'all' });
    expect(skill.texts.join('\n')).toContain('SKILL-CHAY');
    expect(skill.texts.join('\n')).toContain('MO-TA-SKILL');
    expect(skill.marks).toEqual([]);
  });

  it('F04 R4: file nhắc bằng `@` do agent tự đọc bằng tool Read, qua guard của engine, có trong event của lượt', { timeout: TIMEOUT }, async () => {
    const asked: unknown[] = [];
    const file_path = path.join(cwd, 'a.ts');
    model.replies.push([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path } }]);
    const r = await turn('xem @a.ts', { toolGuard: (c) => (asked.push(c), Promise.resolve({ decision: 'pass' })) });
    expect(asked).toEqual([{ tool: 'Read', input: { file_path } }]);
    expect(r.events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'tool_call', name: 'Read', input: { file_path } })]));
    expect(JSON.stringify(r.events.filter((e) => e.type === 'tool_result'))).toContain('DAU-A');
    expect(r.marks).toEqual(['DAU-A']);
  });
});

describe('provider-claude — biến env cố định', () => {
  it('đặt cho mọi lần mở Claude Code; env của máy và envAllow của project không ghi đè được, kể cả tên khác hoa thường', async () => {
    const names = ['CLAUDE_CODE_DISABLE_FILE_MENTIONS', 'claude_code_disable_file_mentions', 'Claude_Code_Disable_File_Mentions'];
    const spy = replayQuery(loadFixture('basic', '.'));
    const provider = createClaudeProvider({ query: spy.query, homeDir: '.', env: { PATH: 'p', ...Object.fromEntries(names.map((n) => [n, '0'])) }, envAllow: names });
    const fixed = () => Object.entries(spy.lastOptions()?.env ?? {}).filter(([k]) => k.toUpperCase() === names[0]);
    for (const over of [{}, { resumeSessionId: 's' }, { profile: 'none' as const }]) {
      await runTurn(provider, { cwd: '.', prompt: 'hi', model: 'haiku', profile: 'read-only', limits: { maxTurns: 1, timeoutMin: 1 }, ...over });
      expect(fixed(), JSON.stringify(over)).toEqual([[names[0], '1']]);
    }
    const models = replayQuery([]);
    await createClaudeProvider({ query: models.query, env: { PATH: 'p' } }).listModels();
    expect(models.lastOptions()?.env).toMatchObject({ PATH: 'p', ...CLAUDE_FIXED_ENV });
    expect(withFixedEnv({ PATH: 'p' })).toEqual({ PATH: 'p', ...CLAUDE_FIXED_ENV });
  });
});
