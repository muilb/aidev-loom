// T-05-23: theo dõi `<AIDEV_HOME>/workflows/` và topic `workflows` (F05 R10, AC-05-13 phía engine). Phần logic dùng `watch` và đồng hồ giả;
// phần cuối chạy `fs.watch` thật qua engine thật.
import fs from 'node:fs';
import path from 'node:path';
import { createEngineClient, type EngineClient, type WorkflowsTopicEvent } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { userWorkflows } from '../src/user-workflows.ts';
import { WATCH_DELAY_MS, WATCH_RETRY_MS, type WatchDir, watchUserWorkflows } from '../src/user-workflows-watch.ts';
import { manualTimers, tempHome, transportPair } from './helpers.ts';

const yaml = (id: string, title: string, prompt = 'prompt: "xem"') =>
  `schema: aidev/workflow@1\nid: ${id}\ntitle: ${title}\nworkspace: none\nsteps:\n  - id: s\n    uses: agent\n    with: { role: reviewer, profile: read-only, ${prompt} }\n`;

function put(home: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    const file = path.join(home, 'workflows', f);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
}
const drop = (home: string) => fs.rmSync(path.join(home, 'workflows'), { recursive: true, force: true, maxRetries: 5 });

interface FakeWatcher { dir: string; recursive: boolean; event: Parameters<WatchDir>[2]; error: Parameters<WatchDir>[3] }

function fake(files: Record<string, string> = {}) {
  const home = tempHome();
  put(home, files);
  const open = new Set<FakeWatcher>();
  const events: string[][] = [];
  const errors: string[] = [];
  const timers = manualTimers();
  const state = { opened: 0, broken: false };
  const watch: WatchDir = (dir, recursive, event, error) => {
    if (state.broken) throw Object.assign(new Error(dir), { code: 'EMFILE' });
    state.opened++;
    const w = { dir, recursive, event, error };
    open.add(w);
    return () => void open.delete(w);
  };
  const w = watchUserWorkflows({ home, files: userWorkflows(home), publish: (e) => void events.push(e.ids), onError: (e) => void errors.push(String(e)), watch, timers });
  const of = (recursive: boolean): FakeWatcher => {
    const found = [...open].find((x) => x.recursive === recursive);
    if (!found) throw new Error(`không có watcher recursive=${recursive}`);
    return found;
  };
  return {
    home, open, events, errors, timers, state, w,
    root: () => of(false),
    dir: () => of(true),
    /** Có đang theo dõi chính thư mục workflows không. */
    watching: () => [...open].some((x) => x.recursive),
    /** Tin của `fs.watch` trong thư mục, rồi chờ hết hạn. */
    signal() {
      of(true).event('change', null);
      timers.advance(WATCH_DELAY_MS);
    },
  };
}

describe('engine-host: theo dõi thư mục workflow (T-05-23), watch giả', () => {
  it('F05 R10: đăng ký lần đầu chỉ ghi mốc; sửa workflow → sau 200 ms phát đúng id, nhiều tin dồn thành một', () => {
    const t = fake({ 'a.yaml': yaml('aa', 'A'), 'b.yml': yaml('bb', 'B') });
    t.w.start();
    expect(t.events).toEqual([]);
    put(t.home, { 'a.yaml': `# chú thích\n${yaml('aa', 'A')}` });
    for (let i = 0; i < 5; i++) t.dir().event('change', 'a.yaml');
    t.timers.advance(WATCH_DELAY_MS - 1);
    expect(t.events).toEqual([]);
    t.timers.advance(1);
    expect(t.events).toEqual([['aa']]);
    expect(t.timers.pending()).toBe(0);
  });

  it('F05 R10: có tin nhưng nội dung như cũ → không phát', () => {
    const files = { 'a.yaml': yaml('aa', 'A', 'prompt_file: prompts/x.md'), 'prompts/x.md': 'x' };
    const t = fake(files);
    t.w.start();
    put(t.home, files);
    t.signal();
    put(t.home, { 'ghi-chu.txt': 'không phải workflow' });
    t.signal();
    expect(t.events).toEqual([]);
  });

  it('F05 R10: sửa prompt → id của mọi workflow dùng nó; prompt chưa ai dùng → ids rỗng', () => {
    const t = fake({
      'a.yaml': yaml('aa', 'A', 'prompt_file: prompts/sub/x.md'), 'b.yaml': yaml('bb', 'B', 'prompt_file: prompts/sub/x.md'), 'c.yaml': yaml('cc', 'C'),
      'prompts/sub/x.md': 'x', 'prompts/le.md': 'lẻ',
    });
    t.w.start();
    put(t.home, { 'prompts/sub/x.md': 'mới' });
    t.signal();
    put(t.home, { 'prompts/le.md': 'mới' });
    t.signal();
    fs.rmSync(path.join(t.home, 'workflows/prompts/sub/x.md'));
    t.signal();
    expect(t.events).toEqual([['aa', 'bb'], [], ['aa', 'bb']]);
  });

  it('F05 R10: prompt_file ngoài prompts/ cũng được so', () => {
    const t = fake({ 'a.yaml': yaml('aa', 'A', 'prompt_file: khac.md'), 'khac.md': 'x' });
    t.w.start();
    put(t.home, { 'khac.md': 'mới' });
    t.signal();
    expect(t.events).toEqual([['aa']]);
  });

  it('F05 R10: đổi id → cả id cũ và mới; file đang tốt thành hỏng → id cũ; file hỏng mới → ids rỗng', () => {
    const t = fake({ 'a.yaml': yaml('aa', 'A') });
    t.w.start();
    put(t.home, { 'a.yaml': yaml('moi', 'A') });
    t.signal();
    put(t.home, { 'a.yaml': 'id: [hỏng' });
    t.signal();
    put(t.home, { 'z.yaml': 'id: [hỏng' });
    t.signal();
    expect(t.events).toEqual([['aa', 'moi'], ['moi'], []]);
  });

  it('F05 R10: thư mục chưa có → không ném, không hẹn giờ, không tự tạo; tạo sau, xoá, tạo lại đều báo', () => {
    const t = fake();
    t.w.start();
    expect([t.watching(), t.timers.pending(), fs.existsSync(path.join(t.home, 'workflows'))]).toEqual([false, 0, false]);
    // Thư mục cha còn chứa DB của app: tên khác thì bỏ qua.
    t.root().event('change', 'aidev.db-wal');
    expect(t.timers.pending()).toBe(0);

    const parent = () => {
      t.root().event('rename', 'workflows');
      t.timers.advance(WATCH_DELAY_MS);
    };
    put(t.home, { 'a.yaml': yaml('aa', 'A') });
    parent();
    expect(t.watching()).toBe(true);
    drop(t.home);
    t.dir().error(Object.assign(new Error('x'), { code: 'EPERM' }));
    parent();
    expect(t.watching()).toBe(false);
    put(t.home, { 'a.yaml': yaml('aa', 'A') });
    parent();
    put(t.home, { 'a.yaml': yaml('aa', 'A2') });
    t.signal();
    expect(t.events).toEqual([['aa'], ['aa'], ['aa'], ['aa']]);
    expect([t.errors, t.open.size, t.timers.pending()]).toEqual([[], 2, 0]);
  });

  it('F05 R10: fs.watch báo lỗi → đọc lại, mở lại sau WATCH_RETRY_MS; không mở được thì thử tiếp, log một lần', () => {
    const t = fake({ 'a.yaml': yaml('aa', 'A') });
    t.w.start();
    t.state.broken = true;
    put(t.home, { 'a.yaml': yaml('aa', 'A2') });
    t.dir().error(Object.assign(new Error('x'), { code: 'EMFILE' }));
    t.timers.advance(WATCH_DELAY_MS);
    expect(t.events).toEqual([['aa']]);
    t.timers.advance(3 * WATCH_RETRY_MS);
    expect(t.open.size).toBe(0);
    expect(t.errors).toEqual([expect.stringContaining('(EMFILE)')]);
    expect(t.errors.join()).not.toContain(t.home);

    t.state.broken = false;
    put(t.home, { 'a.yaml': yaml('aa', 'A3') });
    t.timers.advance(WATCH_RETRY_MS);
    expect([t.events.length, t.open.size, t.timers.pending()]).toEqual([2, 2, 0]);
  });

  it('F05 R10: bỏ sót tin → đăng ký thêm thì đọc lại ngay, danh mục được hỏi thì đọc lại sau 200 ms', () => {
    const t = fake({ 'a.yaml': yaml('aa', 'A') });
    t.w.start();
    put(t.home, { 'a.yaml': yaml('aa', 'A2') });
    t.w.start();
    expect([t.events, t.open.size]).toEqual([[['aa']], 2]);
    put(t.home, { 'a.yaml': yaml('aa', 'A3') });
    t.w.poke();
    t.w.poke();
    t.timers.advance(WATCH_DELAY_MS);
    expect(t.events).toHaveLength(2);
  });

  it('F05 R10: dừng → đóng hết watcher và timer, tin muộn bị bỏ; chạy lại thì báo phần đổi trong lúc dừng', () => {
    const t = fake({ 'a.yaml': yaml('aa', 'A') });
    t.w.poke();
    expect(t.timers.pending()).toBe(0);
    t.w.start();
    const old = t.dir();
    old.event('change', 'a.yaml');
    old.error(new Error('x'));
    expect(t.timers.pending()).toBe(2);
    t.w.stop();
    put(t.home, { 'a.yaml': yaml('aa', 'A2') });
    old.event('change', 'a.yaml');
    old.error(new Error('x'));
    t.w.poke();
    expect([t.open.size, t.timers.pending(), t.events]).toEqual([0, 0, []]);
    t.w.start();
    expect(t.events).toEqual([['aa']]);
  });
});

describe('engine-host: topic workflows trên engine thật, fs.watch thật (T-05-23)', () => {
  const engines: Engine[] = [];
  afterEach(() => engines.splice(0).forEach((e) => e.close()));

  function boot(files: Record<string, string> = {}) {
    const home = tempHome();
    put(home, files);
    const errors: string[] = [];
    const engine = startEngine({ aidevHome: home, keyring: null, dbFile: ':memory:', workflowsDir: null, onError: (e) => void errors.push(String(e)) });
    engines.push(engine);
    const connect = () => {
      const { server, client } = transportPair();
      const off = engine.connect(server);
      return { off, client: createEngineClient(client) };
    };
    return { home, engine, errors, connect };
  }
  /** Đăng ký rồi chờ engine trả lời một query gửi sau nó: mốc so đã có. */
  async function listen(c: EngineClient) {
    const got: WorkflowsTopicEvent[] = [];
    const off = c.subscribe('workflows', (evs) => void got.push(...evs));
    await c.call('ping', {});
    return { got, off, ids: () => got.flatMap((e) => e.ids) };
  }
  const soon = { timeout: 10_000, interval: 20 };

  it('AC-05-13: sửa file bằng editor ngoài, sửa prompt, xoá rồi tạo lại thư mục → client đăng ký nhận id', async () => {
    const e = boot({ 'a.yaml': yaml('aa', 'A', 'prompt_file: prompts/x.md'), 'b.yaml': yaml('bb', 'B'), 'prompts/x.md': 'x' });
    const { got, ids } = await listen(e.connect().client);
    expect(got).toEqual([]);

    put(e.home, { 'b.yaml': yaml('bb', 'B2') });
    await expect.poll(ids, soon).toContain('bb');
    got.length = 0;
    put(e.home, { 'prompts/x.md': 'mới' });
    await expect.poll(ids, soon).toContain('aa');
    got.length = 0;
    drop(e.home);
    await expect.poll(() => got.length, soon).toBeGreaterThan(0);
    await expect.poll(() => fs.existsSync(path.join(e.home, 'workflows')), soon).toBe(false);
    got.length = 0;
    put(e.home, { 'c.yaml': yaml('cc', 'C') });
    await expect.poll(ids, soon).toContain('cc');
    got.length = 0;
    put(e.home, { 'c.yaml': yaml('cc', 'C2') });
    await expect.poll(ids, soon).toContain('cc');
    expect(e.errors).toEqual([]);
  });

  it('AC-05-13: thư mục tạo sau khi đăng ký → nhận; kết nối cuối huỷ đăng ký hay ngắt → thôi nhận, đăng ký lại → nhận phần đã đổi', async () => {
    const e = boot();
    const one = e.connect();
    const two = e.connect();
    const a = await listen(one.client);
    const b = await listen(two.client);
    expect(fs.existsSync(path.join(e.home, 'workflows'))).toBe(false);
    put(e.home, { 'a.yaml': yaml('aa', 'A') });
    await expect.poll(a.ids, soon).toContain('aa');
    await expect.poll(b.ids, soon).toContain('aa');

    a.off();
    b.got.length = 0;
    put(e.home, { 'a.yaml': yaml('aa', 'A2') });
    await expect.poll(b.ids, soon).toContain('aa');
    two.off();
    a.got.length = 0;
    put(e.home, { 'a.yaml': yaml('aa', 'A3') });
    const again = await listen(one.client);
    await expect.poll(again.ids, soon).toEqual(['aa']);
    expect(a.got).toEqual([]);
    e.engine.close();
    expect(e.errors).toEqual([]);
  });
});
