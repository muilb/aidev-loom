// T-08-10: kịch bản bước `check` trên engine thật + git thật + lệnh thật (F08 §7). AC-08-07 (huỷ khi check đang chạy, cả cây tiến
// trình chết) đã có ở `git-pr-flow.test.ts`; ở đây thêm ca huỷ khi check đang chờ khoá `exclusive`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { SessionDetail, SessionNode, SessionTree } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { agentStep, checksYaml, checkStep, commitStep, readLog, scenario, type SessionView, tool } from './check-scenario.ts';
import { transportPair } from './helpers.ts';

const T = 180_000;
const FLOW = [agentStep(), commitStep(), checkStep(['unit'], { on_fail: { goto: 'code', max_attempts: 3, feedback: 'findings' } })];
const pkg = (extra: object = {}) => JSON.stringify({ name: 'du-an', version: '1.0.0', private: true, scripts: { test: 'node test.mjs' }, ...extra });

describe('check — cây sạch và vòng sửa (T-08-10)', () => {
  it('AC-08-01, INV-07: agent để lại npm.cmd giả bị gitignore → check `npm test` vẫn chạy test thật, file giả không còn lúc check chạy', { timeout: T }, async () => {
    const s = await scenario({
      // Test thật: đỏ khi a.ts còn sai; in ra file giả có còn trong cây không.
      files: () => ({
        ...checksYaml({ unit: { run: 'npm test', timeout: 120 } }),
        '.gitignore': 'npm.cmd\n',
        'package.json': pkg(),
        'test.mjs': "import fs from 'node:fs';\nconst ok = fs.readFileSync('a.ts', 'utf8').includes('dung');\nconsole.log(JSON.stringify({ summary: `test thật, npm.cmd ${fs.existsSync('npm.cmd') ? 'còn' : 'không còn'}` }));\nprocess.exit(ok ? 0 : 1);\n",
      }),
      workflows: { kiem: FLOW },
      agent: (t) => ({ 'npm.cmd': '@exit /b 0\r\n', 'a.ts': t.attempt === 1 ? 'export const a = "sai";\n' : 'export const a = "dung";\n' }),
    });
    const x = await s.create('kiem');
    expect(await x.settled()).toBe('succeeded');
    // File giả trả 0 ở mọi lần: lần đầu trượt nghĩa là test thật đã chạy.
    expect(x.states('test')).toEqual(['1:failed:step_failed', '2:passed']);
    expect(x.runs('test').map((r) => r.out?.results.map((c) => [c.exitCode, c.summary]))).toEqual([
      [[1, 'test thật, npm.cmd không còn']], [[0, 'test thật, npm.cmd không còn']],
    ]);
    // Bước commit không đưa file bị ignore vào branch.
    expect(fs.existsSync(path.join(x.workspace().path, 'npm.cmd'))).toBe(false);
  });

  it('AC-08-04: check exit 2 ba lần → failed: env_error, lệnh chạy đúng ba lần, không quay lại bước sửa, bộ đếm max_attempts không tăng', { timeout: T }, async () => {
    let log = '';
    const s = await scenario({
      files: (root) => {
        log = path.join(root, 'chay.log');
        const run = tool(root, 'moi-truong', "import fs from 'node:fs';\nfs.appendFileSync(process.argv[2], '{}\\n');\nprocess.exit(2);\n");
        return checksYaml({ unit: { run: run(log), timeout: 60 } });
      },
      workflows: { kiem: FLOW },
      agent: () => ({ 'a.ts': 'export const a = 2;\n' }),
    });
    const x = await s.create('kiem');
    expect(await x.settled()).toMatch(/^failed:/);
    expect(x.states('test')).toEqual(['1:failed:env_error']);
    expect(readLog(log)).toHaveLength(3);
    expect(x.states('code')).toEqual(['1:passed']);
    expect(x.events('loop_iteration')).toEqual([]);
    expect(s.db.prepare('SELECT count FROM loop_counters WHERE session_id = ?').all(x.id)).toEqual([]);
  });

  it('AC-08-05: finding JSON của check vào feedback của bước agent (khớp step_run_feedback); vòng sau hết lỗi → resolved', { timeout: T }, async () => {
    const LOI1 = 'thiếu kiểm tra null';
    const LOI2 = 'sai tên biến';
    const s = await scenario({
      // Mỗi dòng của loi.txt là một lỗi còn lại.
      files: (root) => ({
        ...checksYaml({ unit: { run: tool(root, 'lint', [
          "import fs from 'node:fs';",
          "const left = fs.existsSync('loi.txt') ? fs.readFileSync('loi.txt', 'utf8').split('\\n').filter(Boolean) : [];",
          "console.log('đang kiểm…');",
          "console.log(JSON.stringify({ summary: left.length + ' lỗi', findings: left.map((message, i) => ({ file: 'a.ts', line: i + 1, severity: 'major', message })) }));",
          'process.exit(left.length ? 1 : 0);',
        ].join('\n'))(), timeout: 60 } }),
      }),
      workflows: { kiem: FLOW },
      agent: (t) => ({ 'loi.txt': t.attempt === 1 ? `${LOI1}\n${LOI2}\n` : t.attempt === 2 ? `${LOI2}\n` : '' }),
    });
    const x = await s.create('kiem');
    expect(await x.settled()).toBe('succeeded');
    expect(x.states('test')).toEqual(['1:failed:step_failed', '2:failed:step_failed', '3:passed']);
    expect([1, 2, 3].map((n) => x.feedback('code', n))).toEqual([[], [LOI2, LOI1], [LOI2]]);
    const code = s.turns.filter((t) => t.step === 'code');
    expect(code.map((t) => [LOI1, LOI2].map((m) => t.prompt.includes(m)))).toEqual([[false, false], [true, true], [false, true]]);
    expect(x.findings()).toEqual([LOI2, LOI1].map((message) => expect.objectContaining({ message, source: 'check:unit', state: 'resolved', by: 'check' })));
  });
});

/** Script ghi mốc bắt đầu / kết thúc; `unit` chờ tới khi cả hai session cùng đang chạy nó; `e2e` chạy `ms` rồi thoát, `ms` = 0 thì chạy tới khi có file `nha`. */
const PROBE = `import fs from 'node:fs';
import path from 'node:path';
const [, , name, dir, ms] = process.argv;
const sleep = (n) => new Promise((r) => setTimeout(r, n));
const start = Date.now();
if (name === 'unit') {
  fs.writeFileSync(path.join(dir, 'unit-' + process.pid), '');
  while (fs.readdirSync(dir).filter((f) => f.startsWith('unit-')).length < 2) await sleep(20);
} else {
  fs.appendFileSync(path.join(dir, 'bat-dau.log'), JSON.stringify({ cwd: process.cwd() }) + '\\n');
  await sleep(Number(ms));
  while (ms === '0' && !fs.existsSync(path.join(dir, 'nha'))) await sleep(20);
}
fs.appendFileSync(path.join(dir, name + '.log'), JSON.stringify({ cwd: process.cwd(), start, end: Date.now() }) + '\\n');
`;
interface Span { cwd: string; start: number; end: number }

describe('check — khoá exclusive giữa hai session (T-08-10, F08 R2b)', () => {
  /** `ms`: thời gian chạy của `e2e`; `timeout` (giây) phải ngắn hơn hai lần chạy cộng lại để thấy thời gian chờ không bị tính. */
  const boot = async (checks: string[], ms: number, timeout: number) => {
    let dir = '';
    const s = await scenario({
      files: (root) => {
        dir = path.join(root, 'moc');
        fs.mkdirSync(dir);
        const probe = tool(root, 'probe', PROBE);
        return checksYaml({ unit: { run: probe('unit', dir), timeout: 60 }, e2e: { run: probe('e2e', dir, String(ms)), timeout, exclusive: 'db' } });
      },
      workflows: { kiem: [agentStep(), commitStep(), checkStep(checks)] },
      // Nội dung khác nhau theo worktree: hai session cùng HEAD thì lần sau lấy kết quả từ cache (R5), không chạy.
      agent: (t) => ({ 'a.ts': `export const a = ${JSON.stringify(path.basename(t.cwd))};\n` }),
    });
    return { s, letGo: () => fs.writeFileSync(path.join(dir, 'nha'), ''), log: (name: string) => readLog<Span>(path.join(dir, `${name}.log`)) };
  };

  it('AC-08-10: e2e (exclusive: db) của hai session không chồng thời gian, unit chạy song song, thời gian chờ không tính vào timeout', { timeout: T }, async () => {
    const { s, log } = await boot(['unit', 'e2e'], 6_000, 11);
    const all = await Promise.all([s.create('kiem'), s.create('kiem')]);
    expect(await Promise.all(all.map((x) => x.settled()))).toEqual(['succeeded', 'succeeded']);
    // `unit` chỉ thoát được khi cả hai cùng chạy.
    expect(log('unit')).toHaveLength(2);
    const [first, second] = log('e2e').sort((a, b) => a.start - b.start);
    expect(new Set([first?.cwd, second?.cwd]).size).toBe(2);
    expect(second?.start).toBeGreaterThanOrEqual(first?.end ?? Infinity);
  });

  it('F08 R2b, F01 R6: session chờ khoá hiện check và session đang giữ; huỷ session đang chờ → bỏ chờ, lệnh không chạy; session giữ khoá chạy xong và khoá được nhả cho session sau', { timeout: T }, async () => {
    const { s, log, letGo } = await boot(['e2e'], 0, 120);
    const pair = transportPair();
    s.engine.connect(pair.server);
    /** Trạng thái và lý do chờ của mỗi lần engine đẩy session lên topic `sessions` (cây session đọc từ đây). */
    const pushes = (x: SessionView) => (pair.sentToClient as { topic?: string; events?: { type: string; node?: SessionNode }[] }[]).filter((p) => p.topic === 'sessions')
      .flatMap((p) => p.events ?? []).flatMap((e) => (e.type === 'session_upsert' && e.node?.id === x.id ? [[e.node.state, e.node.queueReason]] : []));
    const pushed = (x: SessionView) => pushes(x).at(-1)?.[1];
    const holder = await s.create('kiem');
    await expect.poll(() => log('bat-dau').length, { timeout: 60_000 }).toBe(1);
    const waiter = await s.create('kiem');
    await expect.poll(() => waiter.states('test'), { timeout: 60_000 }).toEqual(['1:running']);
    // T-08-17: session đang chờ nói rõ chờ check nào của session nào; session giữ khoá thì không.
    const reason = async (x: SessionView) => (await s.call<SessionDetail>('query', 'session.get', { sessionId: x.id })).queueReason;
    const waiting = { kind: 'exclusive_check', check: 'e2e', sessionSeq: (await s.call<SessionDetail>('query', 'session.get', { sessionId: holder.id })).seq };
    await expect.poll(() => reason(waiter), { timeout: 60_000 }).toEqual(waiting);
    expect(await reason(holder)).toBeNull();
    await expect.poll(() => pushed(waiter), { timeout: 10_000 }).toEqual(waiting);
    // T-01-16: mở app lúc này → lần đọc cây đầu tiên đã có lý do.
    const tree = await s.call<SessionTree>('query', 'session.tree', {});
    const nodeReason = (x: SessionView) => tree.projects.flatMap((p) => p.roots).find((r) => r.id === x.id)?.queueReason;
    expect([nodeReason(waiter), nodeReason(holder)]).toEqual([waiting, null]);
    await s.call('command', 'session.cancel', { sessionId: waiter.id });
    await expect.poll(() => waiter.states('test'), { timeout: 10_000 }).toEqual(['1:cancelled']);
    expect(await reason(waiter)).toBeNull();
    // Session chờ thứ hai: nhận khoá khi session giữ xong.
    const heir = await s.create('kiem');
    await expect.poll(() => pushed(heir), { timeout: 60_000 }).toEqual(waiting);
    expect(holder.states('test')).toEqual(['1:running']);
    letGo();
    expect(await holder.settled()).toBe('succeeded');
    expect(await heir.settled()).toBe('succeeded');
    expect(await reason(heir)).toBeNull();
    // Các lần đẩy của session chờ: có lý do rồi về null khi vẫn `running` (không đợi tới lúc session xong).
    const steps = () => pushes(heir).filter((v, i, all) => JSON.stringify(v) !== JSON.stringify(all[i - 1]));
    await expect.poll(steps, { timeout: 10_000 }).toEqual([['queued', null], ['running', null], ['running', waiting], ['running', null], ['succeeded', null]]);
    expect(log('bat-dau').map((r) => path.basename(r.cwd))).toEqual([holder, heir].map((x) => path.basename(x.workspace().path)));
  });
});

/** Gói npm một file, đóng thành `.tgz` ngay trong test (tar ustar tối thiểu). */
function tarball(files: Record<string, string>): Buffer {
  const blocks = Object.entries(files).flatMap(([name, body]) => {
    const data = Buffer.from(body);
    const head = Buffer.alloc(512);
    head.write(`package/${name}`, 0);
    head.write('0000644\0' + '0000000\0' + '0000000\0' + `${data.length.toString(8).padStart(11, '0')}\0` + '00000000000\0' + ' '.repeat(8) + '0', 100);
    head.write('ustar\0' + '00', 257);
    head.write(`${head.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
    return [head, data, Buffer.alloc((512 - (data.length % 512)) % 512)];
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

describe('check — cache gói dùng chung (T-08-10, F08 R1b)', () => {
  const servers: http.Server[] = [];
  afterEach(() => servers.splice(0).forEach((s) => s.close()));

  it('AC-08-11: hai session chạy `npm ci` với shared_cache → cùng thư mục cache của project, cả hai pass, lần sau không tải lại gói', { timeout: T }, async () => {
    const tgz = tarball({ 'package.json': '{"name":"goi","version":"1.0.0","main":"index.js"}', 'index.js': 'module.exports = 42;\n' });
    const hits: string[] = [];
    const server = http.createServer((req, res) => {
      hits.push(req.url ?? '');
      res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(tgz);
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/goi-1.0.0.tgz`;
    const lock = {
      name: 'du-an', version: '1.0.0', lockfileVersion: 3, requires: true,
      packages: {
        '': { name: 'du-an', version: '1.0.0', dependencies: { goi: url } },
        'node_modules/goi': { version: '1.0.0', resolved: url, integrity: `sha512-${createHash('sha512').update(tgz).digest('base64')}` },
      },
    };
    const s = await scenario({
      files: () => ({
        ...checksYaml(
          { unit: { setup: 'npm ci --no-audit --no-fund --no-update-notifier', run: 'npm test', timeout: 120 } },
          { shared_cache: { npm_config_cache: 'npm' }, cache_dirs: ['node_modules'] },
        ),
        '.gitignore': 'node_modules/\n',
        'package.json': pkg({ dependencies: { goi: url } }),
        'package-lock.json': JSON.stringify(lock),
        'test.mjs': "import goi from 'goi';\nconsole.log(JSON.stringify({ summary: `goi=${goi} cache=${process.env.npm_config_cache}` }));\n",
      }),
      workflows: { kiem: [agentStep(), commitStep(), checkStep(['unit'])] },
      agent: (t) => ({ 'a.ts': `export const a = ${JSON.stringify(path.basename(t.cwd))};\n` }),
    });
    const cache = path.join(s.home, 'cache', s.projectId, 'npm');
    const seen: number[] = [];
    for (let i = 0; i < 2; i++) {
      const x = await s.create('kiem');
      expect(await x.settled()).toBe('succeeded');
      expect(x.runs('test')[0]?.out?.results).toEqual([expect.objectContaining({ status: 'passed', cached: false, summary: `goi=42 cache=${cache}` })]);
      expect(fs.existsSync(path.join(x.workspace().path, 'node_modules', 'goi', 'index.js'))).toBe(true);
      seen.push(hits.length);
    }
    expect(seen).toEqual([1, 1]);
    expect(fs.existsSync(path.join(cache, '_cacache'))).toBe(true);
  });
});
