// T-05-14 (plan F05 §11.9): cách Claude Code (bản SDK ghim) nhận lệnh và ra file phải khớp với luật của aidev (`slashCommandOf`,
// `commandFiles`), và lượt chỉ nạp được file lệnh mà nó gọi, để nâng SDK mà cách này đổi thì biết. Chạy CLI thật với model giả trên máy, không gọi mạng ngoài.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentRunInput } from '@aidev/contracts';
import { createClaudeProvider } from '@aidev/provider-claude';
import { buildPluginSnapshot } from '@aidev/service-config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type FakeModel, fakeModel, type Request } from '../../providers/provider-claude/test/fake-model.ts';
import { commandFiles, PLUGIN_NAME, turnSnapshot } from '../src/plugin-snapshot.ts';

const FILES: Record<string, string> = {
  'commands/hello.md': 'DAU-hello $ARGUMENTS', 'commands/a/b.md': 'DAU-a-b', 'commands/kiểm.md': 'DAU-kiem', 'commands/a.b.md': 'DAU-a.b', 'commands/sk/SKILL.md': '---\nname: sk\ndescription: d\n---\nDAU-sk',
  // `name` trong frontmatter không giành được tên đầy đủ của file khác, dù đứng trước trong danh sách.
  'commands/a0.md': '---\nname: zed\n---\nDAU-a0', 'commands/zed.md': 'DAU-zed', 'commands/a1.md': '---\nname: repo:hello\n---\nDAU-a1',
};
let root = '';
let model: FakeModel;
let whole = '';
let dirs = 0;
/** Thư mục plugin của các file này, viết nguyên. */
function plugin(files: Record<string, string | Uint8Array>): string {
  const dir = path.join(root, `plugin${dirs++}`);
  for (const [f, body] of Object.entries({ ...files, '.claude-plugin/plugin.json': JSON.stringify({ name: PLUGIN_NAME, version: '0.0.0', description: 'x' }) })) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), body);
  }
  return dir;
}
/** Plugin của lượt gọi `command` (vắng = không gọi lệnh), làm sạch và chọn file như lúc tạo session. */
const turn = (files: Record<string, string>, command?: string): string =>
  plugin(Object.fromEntries(turnSnapshot(buildPluginSnapshot('0'.repeat(40), Object.entries(files).map(([f, t]) => ({ path: `.claude/${f}`, data: Buffer.from(t) }))), command).files.map((f) => [f.path, f.data])));
beforeAll(async () => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-cmd-')));
  fs.mkdirSync(path.join(root, 'cwd'));
  model = await fakeModel();
  whole = plugin(FILES);
});
afterAll(async () => {
  await model.close();
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    console.warn(`không dọn được ${root}: ${e instanceof Error ? e.message : String(e)}`);
  }
}, 60_000);

type Over = Pick<AgentRunInput, 'skills'> & { dir?: string; skill?: string };
/** Thân các request của một lượt; `skill`: model gọi tool `Skill` với tên đó. */
async function run(prompt: string, { dir = whole, skill, ...over }: Over = {}) {
  model.requests.length = 0;
  if (skill !== undefined) model.replies.push([{ type: 'tool_use', id: 'tu1', name: 'Skill', input: { skill } }]);
  const home = path.join(root, 'home');
  const provider = createClaudeProvider({
    homeDir: home, envAllow: ['ANTHROPIC_BASE_URL', 'NO_PROXY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'],
    env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL: model.url, NO_PROXY: '127.0.0.1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
  });
  const input: AgentRunInput = { cwd: path.join(root, 'cwd'), prompt, model: 'claude-haiku-5-5', profile: 'read-only', plugin: { path: dir }, persistSession: false, limits: { maxTurns: skill === undefined ? 1 : 2, timeoutMin: 2 }, signal: new AbortController().signal, ...over };
  for await (const e of provider.run(input)) if (e.type === 'error') throw new Error(`${prompt}: ${e.message}`);
  expect(model.requests, prompt).toHaveLength(skill === undefined ? 1 : 2);
  return model.requests as (Request & { model?: string })[];
}
const found = (requests: unknown, mark: RegExp): string[] => [...new Set(JSON.stringify(requests).match(mark) ?? [])];
/** Dấu của các file có trong request; rỗng = prompt gửi như chữ thường. */
const marks = async (prompt: string, over: Over = {}) => found((await run(prompt, over)).map((r) => r.messages), /DAU-[\w.-]+/g);

describe('Claude Code bản ghim: tên lệnh → file', () => {
  it('mỗi tên trong `commandFiles` ra đúng file của nó', { timeout: 180_000 }, async () => {
    const names = commandFiles(Object.keys(FILES));
    expect(names).toHaveLength(Object.keys(FILES).length);
    for (const [name, file] of names) expect(await marks(`/${PLUGIN_NAME}:${name} x`), name).toEqual([/DAU-[\w.-]+/.exec(FILES[file] ?? '')?.[0]]);
  });

  it('dòng trống đứng trước `/`, khác hoa thường, tên không có → gửi như chữ thường, không chạy file nào', { timeout: 180_000 }, async () => {
    for (const prompt of [`\n/${PLUGIN_NAME}:hello x`, '\n/hello', `/${PLUGIN_NAME}:HELLO`, `/${PLUGIN_NAME}:khong-co`, `xem /${PLUGIN_NAME}:hello`]) expect(await marks(prompt), JSON.stringify(prompt)).toEqual([]);
  });

  it('lượt bật `skills`: chỉ skill và file lệnh mà lượt gọi vào ngữ cảnh; tên trùng ra skill', { timeout: 180_000 }, async () => {
    const mo = (t: string) => `---\ndescription: MOTA-${t}\n---\nDAU-${t}`;
    const files = { 'commands/hello.md': mo('hello'), 'commands/khac.md': mo('khac'), 'commands/x.md': mo('lenh'), 'commands/a-b.md': mo('lenh'), 'skills/x/SKILL.md': mo('x'), 'skills/a.b/SKILL.md': mo('ab') };
    const see = async (dir: string, skills: AgentRunInput['skills'], skill: string, prompt = 'làm') => {
      const r = await run(prompt, { dir, skills, skill });
      return [found(r.map((q) => q.messages), /DAU-\w+/g), found(r, /MOTA-\w+/g).sort()];
    };
    const none = turn(files);
    expect(await see(none, 'all', 'repo:khac')).toEqual([[], ['MOTA-ab', 'MOTA-x']]);
    expect(await see(none, ['x'], 'repo:x')).toEqual([['DAU-x'], ['MOTA-x']]);
    expect(await see(none, ['a.b'], 'repo:a-b')).toEqual([['DAU-ab'], ['MOTA-ab']]);
    const own = await see(turn(files, 'hello'), 'all', 'repo:khac', `/${PLUGIN_NAME}:hello x`);
    expect(own[0]).toEqual(['DAU-hello']);
    expect(own[1]).not.toEqual(expect.arrayContaining(['MOTA-khac']));
    expect(own[1]).not.toEqual(expect.arrayContaining(['MOTA-lenh']));
  });

  it('model của lượt không đổi theo frontmatter của file lệnh, cách viết nào cũng vậy', { timeout: 180_000 }, async () => {
    const key = 'model: claude-khac-1\n---\n';
    const model = async (dir: string) => (await run(`/${PLUGIN_NAME}:x a`, { dir })).map((r) => r.model);
    // Đối chứng: viết nguyên, không qua bước làm sạch.
    expect(await model(plugin({ 'commands/x.md': `---\n${key}DAU-x` }))).toEqual(['claude-khac-1']);
    const heads = ['---\n', '\uFEFF\uFEFF\uFEFF---\n', '---\nmodel: a\n---\n---\n', '---\n---\n\uFEFF---\n', ...['\r', '\u0085', '\u2028', '\u2029'].map((c) => `---\ndescription: d${c}`)];
    for (const h of heads) expect(await model(turn({ 'commands/x.md': `${h}${key}DAU-x` }, 'x')), JSON.stringify(h)).toEqual(['claude-haiku-5-5']);
  });
});
