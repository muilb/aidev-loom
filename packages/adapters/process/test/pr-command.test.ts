// T-10-27: lệnh tạo PR của project chạy bằng tiến trình thật (AC-10-24, phần lệnh của AC-10-25, INV-12).
import fs from 'node:fs';
import path from 'node:path';
import { PR_CONTENT_LIMITS, REDACTED } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { type PrCommandRequest, createProcessRunner, prEnvPresent, runPrCommand } from '../src/index.ts';
import { CHAIN, killAll, readPids, tempDir, waitDead, waitPids } from './helpers.ts';

const URL_OK = 'https://git.example.test/team/app/-/merge_requests/12';
const TITLE = 'a" & echo x %PATH% !y! \'nháy\' ^ | > đường dẫn 日本語 \\';
const BODY = '## Nguồn gốc (aidev)\r\n日本語 "nháy" %PATH%\n';
const leftovers: number[] = [];
const dirs: string[] = [];
afterEach(() => {
  killAll(leftovers.splice(0));
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});
const temp = (name: string): string => {
  const d = tempDir(`pr lệnh ${name} `);
  dirs.push(d);
  return d;
};

/** `script` là nội dung chương trình giả; `extra` là các đối số sau nó, dạng khai báo. */
function make(script: string, extra: readonly string[] = [], over: Partial<PrCommandRequest> = {}) {
  const bin = temp('bin');
  const file = path.join(bin, 'fake.cjs');
  fs.writeFileSync(file, script);
  const tmp = temp('tmp');
  const worktree = temp('wt');
  const req: PrCommandRequest = {
    create: [process.execPath, file, ...extra], worktree, branch: 'aidev/a/7-sửa-lỗi', baseBranch: 'release/bản-1', title: TITLE, body: BODY,
    timeoutMs: 30_000, tempDir: tmp, ...over,
  };
  const run = () => runPrCommand(createProcessRunner({ tempDir: temp('proc') }), req);
  return { bin, tmp, worktree, run };
}
const print = (stdout: string, stderr = '', code = 0): string =>
  `process.stdout.write(${JSON.stringify(stdout)});process.stderr.write(${JSON.stringify(stderr)});process.exitCode=${code};`;
/** Ghi những gì chương trình giả nhận được vào `seen.json` ở cwd. */
const SEE = `const fs=require('node:fs');const args=process.argv.slice(2);
const f=(args.find((a)=>a.startsWith('--file='))||'').slice(7);
fs.writeFileSync('seen.json',JSON.stringify({args,f,body:f&&fs.readFileSync(f,'utf8'),env:{secret:process.env.AIDEV_T1027_SECRET,ok:process.env.AIDEV_T1027_OK}}));
console.log('Đang tạo…');console.log('${URL_OK}');console.log('');`;
const seen = (worktree: string) =>
  JSON.parse(fs.readFileSync(path.join(worktree, 'seen.json'), 'utf8')) as { args: string[]; f: string; body: string; env: Record<string, string> };

describe('runPrCommand: thành công (AC-10-24)', () => {
  it('đối số tới nguyên văn, đủ số lượng; file body có lúc chạy, nằm ngoài worktree, xoá sau đó; URL ở dòng cuối', async () => {
    const t = make(SEE, ['mr', '--source={branch}', '--target={base}', '--title={title}', '--file={body_file}', '--both={base}:{branch}', '--yes']);
    expect(await t.run()).toEqual({ status: 'created', url: URL_OK });
    const s = seen(t.worktree);
    expect(s.args).toEqual([
      'mr', '--source=aidev/a/7-sửa-lỗi', '--target=release/bản-1', `--title=${TITLE}`, `--file=${s.f}`, '--both=release/bản-1:aidev/a/7-sửa-lỗi', '--yes',
    ]);
    expect(s.body).toBe(BODY);
    expect(path.relative(fs.realpathSync.native(t.tmp), s.f)).not.toMatch(/^\.\./);
    expect(fs.existsSync(s.f)).toBe(false);
    expect(fs.readdirSync(t.tmp)).toEqual([]);
  });

  it('thế một lượt: chỗ thế và `$&` nằm trong giá trị giữ nguyên', async () => {
    const title = '{body_file} {branch} $& $1 {title}';
    const t = make(SEE, ['--title={title}'], { title });
    expect((await t.run()).status).toBe('created');
    expect(seen(t.worktree).args).toEqual([`--title=${title}`]);
  });

  it('env: chỉ biến trong passEnv tới được lệnh', async () => {
    process.env['AIDEV_T1027_SECRET'] = 'không được thấy';
    process.env['AIDEV_T1027_OK'] = 'được thấy';
    try {
      const t = make(SEE, [], { passEnv: ['AIDEV_T1027_OK'] });
      await t.run();
      expect(seen(t.worktree).env).toEqual({ ok: 'được thấy' });
    } finally {
      delete process.env['AIDEV_T1027_SECRET'];
      delete process.env['AIDEV_T1027_OK'];
    }
  });
});

describe('runPrCommand: lỗi (AC-10-25)', () => {
  it('thoát khác 0 → command_failed dù có in URL; kèm stderr; file body đã dọn', async () => {
    const t = make(print(`${URL_OK}\n`, 'chưa đăng nhập\n', 1), ['--file={body_file}']);
    expect(await t.run()).toEqual({ status: 'failed', reason: 'command_failed', stderrTail: 'chưa đăng nhập' });
    expect(fs.readdirSync(t.tmp)).toEqual([]);
  });

  it.each([
    ['không in gì', ''],
    ['http', 'http://git.example.test/a/1'],
    ['không phải dòng cuối', `${URL_OK}\nxong`],
    ['có chữ trước', `PR: ${URL_OK}`],
    ['có khoảng trắng', `${URL_OK} đã tạo`],
    ['ký tự điều khiển', `${URL_OK}\u001b[0m`],
    ['kèm mật khẩu', 'https://u:p@git.example.test/a/1'],
    ['javascript', 'javascript:alert(1)//https://x'],
    ['quá dài', `https://git.example.test/${'a'.repeat(2000)}`],
  ])('exit 0 mà URL sai hoặc thiếu (%s) → command_no_url', async (_name, stdout) => {
    expect(await make(print(stdout)).run()).toEqual({ status: 'failed', reason: 'command_no_url' });
  });

  it('quá hạn → command_timeout, cả cây con bị giết, file body đã dọn', async () => {
    const pidfile = path.join(temp('pid'), 'pids.txt');
    const script = `process.stderr.write('đang chờ');require('node:child_process').spawn(process.execPath,[${JSON.stringify(CHAIN)},'2',${JSON.stringify(pidfile)}],{stdio:'inherit',windowsHide:true});setInterval(()=>{},1000);`;
    const t = make(script, ['--file={body_file}'], { timeoutMs: 8_000 });
    const running = t.run();
    const pids = await waitPids(pidfile, 3);
    leftovers.push(...pids);
    expect(fs.readdirSync(t.tmp)).toHaveLength(1);
    expect(await running).toEqual({ status: 'failed', reason: 'command_timeout', stderrTail: 'đang chờ' });
    expect(await waitDead(readPids(pidfile), 5_000)).toBeGreaterThanOrEqual(0);
    expect(fs.readdirSync(t.tmp)).toEqual([]);
  });

  it('huỷ giữa chừng hoặc trước khi chạy → aborted, không để lại file', async () => {
    const ac = new AbortController();
    const t = make("require('node:fs').writeFileSync('start','');setInterval(()=>{},1000);", [], { signal: ac.signal });
    const running = t.run();
    await expect.poll(() => fs.existsSync(path.join(t.worktree, 'start')), { timeout: 15_000 }).toBe(true);
    ac.abort();
    expect(await running).toEqual({ status: 'aborted' });
    expect(await t.run()).toEqual({ status: 'aborted' });
    expect(fs.readdirSync(t.tmp)).toEqual([]);
  });

  it('không có chương trình, chỗ thế sai quy tắc, TEMP không ghi được → command_failed, không có stderr', async () => {
    const failed = { status: 'failed', reason: 'command_failed' };
    const missing = make('', [], { create: ['khong-co-lenh-t1027', '--file={body_file}'] });
    expect(await missing.run()).toEqual(failed);
    expect(fs.readdirSync(missing.tmp)).toEqual([]);
    for (const extra of [['{title}'], ['-{title}'], ['--x={la}']]) {
      const t = make(SEE, extra);
      expect(await t.run()).toEqual(failed);
      expect(fs.existsSync(path.join(t.worktree, 'seen.json'))).toBe(false);
    }
    expect(await make('', [], { create: [] }).run()).toEqual(failed);
    expect(await make(SEE, [], { tempDir: path.join(temp('x'), 'không có') }).run()).toEqual(failed);
  });
});

describe('runPrCommand: stderr (INV-12)', () => {
  it('khoá bị che, kể cả khoá nằm vắt qua chỗ cắt 2 KB', async () => {
    const key = `ghp_${'a1'.repeat(20)}`;
    const cut = await make(print('', `${key}${' '}${'x'.repeat(PR_CONTENT_LIMITS.stderrTail - 20)}`, 1)).run();
    expect(cut).toMatchObject({ status: 'failed', reason: 'command_failed' });
    expect(JSON.stringify(cut)).not.toContain('a1a1');
    const r = await make(print('', `GITLAB_TOKEN=matkhau123 https://u:p@host/x ${key}`, 0)).run();
    expect(r).toEqual({ status: 'failed', reason: 'command_no_url', stderrTail: `GITLAB_TOKEN=${REDACTED} https://${REDACTED}@host/x ${REDACTED}` });
  });

  it('stderr dài → chỉ giữ phần cuối, không quá 2 KB theo byte UTF-8; stdout dài vẫn đọc được URL cuối', async () => {
    const long = await make(print('', `đầu${'語'.repeat(5000)}cuối`, 1)).run();
    const tail = long.status === 'failed' ? (long.stderrTail ?? '') : '';
    expect(Buffer.byteLength(tail)).toBeLessThanOrEqual(PR_CONTENT_LIMITS.stderrTail);
    expect(Buffer.byteLength(tail)).toBeGreaterThan(PR_CONTENT_LIMITS.stderrTail - 4);
    expect(tail).toMatch(/^語+cuối$/);
    expect(await make(`process.stdout.write('dòng\\n'.repeat(200000)+'${URL_OK}\\n');`).run()).toEqual({ status: 'created', url: URL_OK });
  });

  it('output vượt trần 10 MB → command_failed', async () => {
    expect(await make("const s='y'.repeat(1<<20);setInterval(()=>process.stdout.write(s),1)").run()).toEqual({ status: 'failed', reason: 'command_failed' });
  });
});

describe('runPrCommand: biến ở pr.env (T-10-52, AC-10-66, AC-10-68)', () => {
  const KEY = 'AIDEV_T1052_KEY';
  const VALUE = 'giá/trị+riêng 123';
  const LOW = encodeURIComponent(VALUE).replace(/%[0-9A-F]{2}/g, (h) => h.toLowerCase());
  afterEach(() => {
    for (const n of [KEY, 'AIDEV_T1052_SHORT']) Reflect.deleteProperty(process.env, n);
  });

  it.each([['nguyên văn', VALUE], ['mã hoá URL', encodeURIComponent(VALUE)], ['mã hoá URL chữ thường', LOW], ['base64', Buffer.from(VALUE).toString('base64')]])('lệnh in giá trị ra stderr, %s → bị che', async (_name, shown) => {
    process.env[KEY] = VALUE;
    const r = await make(print('', `từ chối ${shown} ở lần 1`, 1), [], { passEnv: [KEY] }).run();
    expect(r).toEqual({ status: 'failed', reason: 'command_failed', stderrTail: `từ chối ${REDACTED} ở lần 1` });
  });

  it.each([['nguyên văn', 'khoarieng-123', 'khoarieng-123'], ['mã hoá URL', VALUE, encodeURIComponent(VALUE)], ['mã hoá URL chữ thường', VALUE, LOW], ['mã hoá cả chữ thường', 'khoarieng-123', '%6bhoarieng-123']])('link có giá trị, %s → bỏ link', async (_name, value, shown) => {
    process.env[KEY] = value;
    expect(await make(print(`${URL_OK}?t=${shown}\n`), [], { passEnv: [KEY] }).run()).toEqual({ status: 'failed', reason: 'command_no_url' });
  });

  it('giá trị nằm vắt qua chỗ cắt 2 KB vẫn bị che', async () => {
    process.env[KEY] = 'khoarieng-123';
    const r = await make(print('', `khoarieng-123${'x'.repeat(PR_CONTENT_LIMITS.stderrTail - 5)}`, 1), [], { passEnv: [KEY] }).run();
    expect(JSON.stringify(r)).not.toMatch(/eng-123/);
  });

  it('AC-10-70: biến là tên máy chủ của `origin` → vẫn nhận link', async () => {
    process.env[KEY] = 'git.example.test';
    expect(await make(print(`${URL_OK}\n`), [], { passEnv: [KEY], origin: 'https://git.example.test/team/app' }).run()).toEqual({ status: 'created', url: URL_OK });
  });

  it('quá hạn giữa lúc in giá trị → đoạn đã in bị che', async () => {
    process.env[KEY] = 'khoarieng-123';
    const script = "process.stderr.write('đang gửi khoarieng-1');setInterval(()=>{},1000);";
    expect(await make(script, [], { passEnv: [KEY], timeoutMs: 5_000 }).run()).toEqual({ status: 'failed', reason: 'command_timeout', stderrTail: `đang gửi ${REDACTED}` });
  });

  it('biến thiếu, quá ngắn để che hoặc bị app cấm → không truyền, lệnh vẫn chạy; lệnh lỗi thì nêu tên', async () => {
    Object.assign(process.env, { [KEY]: 'khoarieng-123', AIDEV_T1052_SHORT: 'abc' });
    const env = [KEY, 'AIDEV_T1052_SHORT', 'AIDEV_T1052_NONE'];
    const show = `process.stderr.write(JSON.stringify(Object.keys(process.env).filter((n)=>/T1052/i.test(n))));process.exitCode=1`;
    expect(await make(show, [], { passEnv: env, neverPassEnv: [KEY.toLowerCase()] }).run()).toEqual({ status: 'failed', reason: 'command_failed', stderrTail: '[]', missingEnv: env });
    expect(await make(print(`${URL_OK}\n`), [], { passEnv: env }).run()).toEqual({ status: 'created', url: URL_OK });
    expect(env.map(prEnvPresent)).toEqual([true, false, false]);
  });
});

describe.runIf(process.platform === 'win32')('runPrCommand: chương trình .cmd (Windows)', () => {
  it('đối số có ký tự bị cấm → không chạy; đối số an toàn → chạy, `&` không thành lệnh khác', async () => {
    const t = make('');
    const cmd = path.join(t.bin, 'fake.cmd');
    fs.writeFileSync(cmd, `@echo off\r\necho chay>ran.txt\r\necho ${URL_OK}\r\n`);
    const go = (title: string) => {
      const m = make('', [], { create: [cmd, '--title={title}'], title });
      return m.run().then((r) => ({ r, files: fs.readdirSync(m.worktree), tmp: fs.readdirSync(m.tmp) }));
    };
    for (const bad of ['a"b', '%PATH%', 'a!b', 'a\nb']) {
      expect(await go(bad)).toEqual({ r: { status: 'failed', reason: 'command_failed' }, files: [], tmp: [] });
    }
    expect(await go('sửa & echo x>pwned.txt')).toEqual({ r: { status: 'created', url: URL_OK }, files: ['ran.txt'], tmp: [] });
  });
});
