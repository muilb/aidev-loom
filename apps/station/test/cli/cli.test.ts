// Dòng lệnh của người giữ trạm (plan F17 §7): đi trọn một lượt từ tạo trạm tới thu hồi khoá, trên đĩa và cổng thật.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { JoinOutputSchema, STATION_PATHS, STATION_PROTOCOL_HEADER } from '@aidev/contracts';
import { newId } from '@aidev/station-board/testing';
import { readEpoch } from '@aidev/station-board';
import { afterEach, expect, it } from 'vitest';
import { runCli } from '../../src/cli/run.ts';
import { openHome } from '../../src/setup/home.ts';
import { VERSION, callStation } from '../http/client.ts';
import { openToEveryone, tempPath } from '../setup/temp.ts';

/** Đúng như app hiện: 16 nhóm bốn ký tự, cách nhau một dấu cách. */
const shown = (fingerprint: string): string => (fingerprint.match(/.{4}/g) ?? []).join(' ');

const { execPath } = process;
afterEach(() => void (process.execPath = execPath));

function cli(dir: string) {
  const stop = new AbortController();
  const lines: string[] = [];
  const run = async (...args: string[]) => {
    lines.length = 0;
    const print = (line: string) => void lines.push(line);
    const code = await runCli([...args], { env: { AIDEV_STATION_DIR: dir }, print, printError: print, stop: stop.signal });
    return { code, text: lines.join('\n') };
  };
  /** `start` và chờ trạm in đủ `count` dòng. Trạm thoát sớm thì đỏ ngay, kèm câu trạm báo. */
  const start = async (count = 3, ...args: string[]) => {
    let ended = false;
    const running = run('start', ...args).finally(() => void (ended = true));
    await expect.poll(() => ended || lines.length >= count).toBe(true);
    if (ended) throw new Error(`trạm không chạy: ${lines.join('\n')}`);
    expect(lines).toHaveLength(count);
    return { running };
  };
  return { run, start, lines, stop };
}

/** Cổng trống để ghi sẵn vào cấu hình. Chọn dưới dải cổng hệ điều hành tự cấp, vì các test khác chạy cùng lúc đang lấy cổng ở dải đó. */
async function freePort() {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    const probe = net.createServer();
    const free = await new Promise<boolean>((done) => probe.once('error', () => done(false)).listen(port, '127.0.0.1', () => done(true)));
    if (!free) continue;
    await new Promise((done) => probe.close(done));
    return port;
  }
}

it('tạo trạm, mời, chạy, vào trạm, xem máy, thu hồi, tạo lại chứng chỉ', async () => {
  const dir = tempPath();
  const { run } = cli(dir);
  const made = await run('init', '--host', '127.0.0.1', '--port', '0', '--name', 'Trạm thử');
  expect(made.code).toBe(0);
  const code = /: ([0-9A-Z]{26})$/m.exec((await run('invite', 'An')).text)?.[1];

  const server = cli(dir);
  const { running } = await server.start();
  const port = Number(/:(\d+)$/.exec(server.lines[1] ?? '')?.[1]);
  const { cert, db } = openHome(dir, Date.now());
  db.close();
  expect(server.lines).toEqual(['Trạm "Trạm thử" đang chạy.', `Địa chỉ: https://127.0.0.1:${port}`, `Dấu nhận dạng: ${shown(cert.fingerprint)}`]);
  expect(made.text).toContain(`Dấu nhận dạng: ${shown(cert.fingerprint)}`);
  const joined = await callStation(port, { pinned: cert, path: STATION_PATHS.join, method: 'POST', body: JSON.stringify({ code, deviceName: 'Máy bàn' }) });
  const { deviceId } = JoinOutputSchema.parse(joined.json);
  server.stop.abort();
  expect((await running).code).toBe(0);

  expect((await run('devices')).text).toMatch(new RegExp(`^${deviceId} {2}An · Máy bàn · nối lần cuối \\d{4}-`));
  const status = (await run('status')).text;
  expect(status).toContain('Thành viên: 1 · Máy: 1');
  expect(status).toContain(`Dấu nhận dạng: ${shown(cert.fingerprint)}`);
  expect((await run('revoke', deviceId)).code).toBe(0);
  expect((await run('revoke', deviceId)).code).toBe(1);
  expect((await run('devices')).text).toContain('đã thu hồi');
  expect((await run('cert', 'show')).text).toContain(`Dấu nhận dạng: ${shown(cert.fingerprint)}`);
  const renewed = await run('cert', 'renew');
  const now = /^Dấu nhận dạng mới: ((?:[0-9a-f]{4} ){15}[0-9a-f]{4})$/m.exec(renewed.text)?.[1];
  expect([renewed.code, now === shown(cert.fingerprint)]).toEqual([0, false]);
  expect((await run('cert', 'show')).text).toContain(`Dấu nhận dạng: ${now}`);
});

it('dừng trạm đúng lúc một app đang nối lại để nghe → trạm vẫn tắt ngay', async () => {
  const dir = tempPath();
  const { run } = cli(dir);
  await run('init', '--host', '127.0.0.1', '--port', '0');
  const code = /: ([0-9A-Z]{26})$/m.exec((await run('invite', 'An')).text)?.[1];
  const home = openHome(dir, Date.now());
  const epoch = readEpoch(home.db);
  home.db.close();
  const server = cli(dir);
  const { running } = await server.start();
  const port = Number(/:(\d+)$/.exec(server.lines[1] ?? '')?.[1]);
  const call = (path: string, body: unknown, key?: string) =>
    callStation(port, { pinned: home.cert, path, method: 'POST', body: JSON.stringify(body), headers: { ...VERSION, ...(key && { authorization: `Bearer ${key}` }) } });
  const { deviceKey } = JoinOutputSchema.parse((await call(STATION_PATHS.join, { code, deviceName: 'Máy bàn' })).json);
  const wire = net.connect(port, '127.0.0.1').on('error', () => undefined);
  await new Promise((ready) => wire.once('connect', ready));
  // Trạm trả lời kết nối này thì đã nhận `wire`, vì `wire` tới trước.
  const made = await call(STATION_PATHS.commands, { commandId: newId(Date.now()), name: 'project.create', input: { key: 'WS', name: 'web-shop', repoUrl: null } }, deviceKey);
  const { createdId } = made.json as { createdId: string };
  server.stop.abort();
  const app = tls.connect({ socket: wire, ca: home.cert.certPem, checkServerIdentity: () => undefined }).on('error', () => undefined);
  app.write(`GET ${STATION_PATHS.changes(createdId, epoch, 0)} HTTP/1.1\r\nhost: tram\r\nauthorization: Bearer ${deviceKey}\r\n${STATION_PROTOCOL_HEADER}: ${VERSION[STATION_PROTOCOL_HEADER]}\r\n\r\n`);
  try {
    // Chỉ tính lúc tắt: máy bận thì khởi động lâu, không phải lỗi của ca này.
    const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('trạm chưa tắt sau 5 giây')), 5000).unref());
    expect((await Promise.race([running, late])).code).toBe(0);
  } finally {
    app.destroy();
  }
});

it('`status` biết trạm đang chạy hay không', async () => {
  const dir = tempPath();
  const { run } = cli(dir);
  await run('init', '--host', '127.0.0.1', '--port', String(await freePort()));
  expect((await run('status')).text).toContain('không chạy');
  const server = cli(dir);
  const { running } = await server.start();
  expect((await run('status')).text).toContain('đang chạy.');
  expect(await run('start')).toEqual({ code: 1, text: 'Trạm này đang chạy. Hãy dừng nó trước.' });
  server.stop.abort();
  await running;
});

it('gõ sai lệnh → hướng dẫn, mã 2; làm không được → nói lý do, mã 1', async () => {
  const dir = tempPath();
  const { run } = cli(dir);
  for (const args of [[], ['la'], ['invite'], ['revoke'], ['cert'], ['init', '--la']]) {
    expect(await run(...args), args.join(' ')).toEqual({ code: 2, text: expect.stringContaining('Cách dùng') });
  }
  expect(await run('start')).toEqual({ code: 1, text: expect.stringContaining('Chạy "init" trước') });
  expect(await run('init', '--host', '8.8.8.8')).toEqual({ code: 1, text: expect.stringContaining('ngoài mạng nội bộ') });
  await run('init', '--host', '127.0.0.1');
  expect(await run('invite', 'x'.repeat(101))).toEqual({ code: 1, text: expect.stringContaining('100 ký tự') });
  openToEveryone(dir);
  expect(await run('start')).toEqual({ code: 1, text: expect.stringContaining('Tài khoản khác đọc được') });
});

it('chụp khi trạm đang chạy, khôi phục khi trạm đã dừng; trạm đang chạy thì từ chối khôi phục', async () => {
  const dir = tempPath();
  const { run } = cli(dir);
  await run('init', '--host', '127.0.0.1', '--port', '0');
  expect((await run('restore')).text).toContain('Chưa có bản sao lưu nào');
  const server = cli(dir);
  const { running } = await server.start();
  expect((await run('backup', 'now')).text).toContain('Đã sao lưu vào');
  const names = (await run('restore')).text.split('\n').slice(1);
  expect(names).toEqual([expect.stringMatching(/^station-manual-/), expect.stringMatching(/^station-daily-/)]);
  expect(await run('restore', names[0] ?? '')).toEqual({ code: 1, text: 'Trạm này đang chạy. Hãy dừng nó trước.' });
  server.stop.abort();
  await running;
  expect(await run('restore', names[0] ?? '')).toEqual({ code: 0, text: expect.stringContaining('Đã khôi phục') });
  expect(await run('restore', 'la.db')).toEqual({ code: 1, text: expect.stringContaining('không phải bản sao lưu') });
  expect((await run('backup')).code).toBe(2);
});

it.each([
  ['không gọi được', { at: Date.UTC(2026, 0, 5, 3), failedCode: '2147942487' }, /không gọi được trạm, mã lỗi 2147942487.*Trạm không tự chạy/],
  ['gọi được rồi dừng', { at: Date.UTC(2026, 0, 5, 3), failedCode: null }, /đã gọi được trạm.*station\.log/],
  ['không biết', null, null],
])('T-17-72: trạm không chạy, lần tự chạy gần nhất %s → `status` nói đúng lý do', async (_, launch, expected) => {
  const dir = tempPath();
  const lines: string[] = [];
  const print = (line: string) => void lines.push(line);
  const asked: string[] = [];
  const io = { env: { AIDEV_STATION_DIR: dir }, print, printError: print, stop: new AbortController().signal, lastLaunch: (from: string) => (asked.push(from), launch) };
  // Cổng 1 không có gì nghe.
  await runCli(['init', '--host', '127.0.0.1', '--port', '1'], io);
  lines.length = 0;
  expect(await runCli(['status'], io)).toBe(0);
  expect(lines[0]).toContain('không chạy');
  expect(asked).toEqual([dir]);
  if (expected) expect(lines[1]).toMatch(expected);
  else expect(lines.join()).not.toContain('Lần tự chạy');
});

it('`start --log` ghi mọi dòng vào file; `status` nói bản sao lưu mới nhất', async () => {
  const dir = tempPath();
  const { run } = cli(dir);
  await run('init', '--host', '127.0.0.1', '--port', '0');
  expect((await run('status')).text).toContain(`Bản sao lưu mới nhất: chưa có (${dir}-backup)`);
  fs.mkdirSync(`${dir}-backup`);
  openToEveryone(`${dir}-backup`);
  const server = cli(dir);
  const { running } = await server.start(4, '--log', path.join(dir, 'station.log'));
  server.stop.abort();
  await running;
  const log = fs.readFileSync(path.join(dir, 'station.log'), 'utf8');
  for (const line of server.lines) expect(log).toContain(line);
  expect(log).toContain('Chưa sao lưu được');
});

it('INV-12: khoá trong câu lỗi bị che trước khi vào `station.log` (lỗi sao lưu, lỗi khi trả lời app); dấu nhận dạng giữ nguyên', async () => {
  // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
  const key = `ghp_${'a1B2'.repeat(9)}`;
  const dir = tempPath(`tram ${key} x`);
  const logFile = path.join(tempPath(), '..', 'station.log');
  const { run } = cli(dir);
  await run('init', '--host', '127.0.0.1', '--port', '0');
  const code = /: ([0-9A-Z]{26})$/m.exec((await run('invite', 'An')).text)?.[1];
  const home = openHome(dir, Date.now());
  home.db.prepare(`CREATE TRIGGER hong BEFORE INSERT ON devices BEGIN SELECT RAISE(ABORT, 'hỏng với ${key} nhé'); END`).run();
  home.db.close();
  fs.mkdirSync(`${dir}-backup`);
  openToEveryone(`${dir}-backup`);
  const server = cli(dir);
  const { running } = await server.start(4, '--log', logFile);
  const port = Number(/:(\d+)$/.exec(server.lines[1] ?? '')?.[1]);
  await callStation(port, { pinned: home.cert, path: STATION_PATHS.join, method: 'POST', body: JSON.stringify({ code, deviceName: 'Máy bàn' }) });
  server.stop.abort();
  await running;
  const log = fs.readFileSync(logFile, 'utf8');
  expect(log).toContain('hỏng với [REDACTED] nhé');
  expect(log).toContain('Chưa sao lưu được');
  expect(log + server.lines.join()).not.toContain(key);
  expect(log).toContain(shown(home.cert.fingerprint));
});

it('dữ liệu nằm trong thư mục chương trình lúc `start` → không chạy, lý do có trong file log; vẫn chụp được bản sao lưu', async () => {
  const dir = tempPath();
  const log = path.join(tempPath(), '..', 'station.log');
  const { run } = cli(dir);
  await run('init', '--host', '127.0.0.1', '--port', '0');
  process.execPath = path.join(path.dirname(dir), 'node.exe');
  const started = await run('start', '--log', log);
  expect(started).toEqual({ code: 1, text: expect.stringContaining('phải nằm ngoài thư mục chương trình') });
  expect(fs.readFileSync(log, 'utf8')).toContain('phải nằm ngoài thư mục chương trình');
  expect((await run('backup', 'now')).code).toBe(0);
});
