// T-18-01: đo Claude và Codex nhận ảnh thế nào. Hướng dẫn: t-18-01-do-anh.md. Không có `--chay-that` thì chỉ in lệnh và đếm lượt.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { deflateSync } from 'node:zlib';

const [phase = '', ...flags] = process.argv.slice(2);
const real = flags.includes('--chay-that');
const flag = (name, fallback) => flags.find((f) => f.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const DIR = path.resolve(process.env.DO_ANH_DIR ?? 'do-anh');
const RESULT = path.join(DIR, 'ket-qua.json');
const SIZES = [[1000, 1000], [1920, 1080], [3840, 2160]];
const ASK = 'Mã gồm 8 chữ số ở góc trái trên của ảnh là gì? Chỉ trả lời mã, không thấy thì trả lời KHÔNG.';
const turns = { claude: 0, codex: 0 };

// ───────── Ảnh PNG tự vẽ: nền kẻ sọc, mã 8 chữ số cao 14 px ─────────
const ROWS = [['7', '5', '5', '5', '7'], ['2', '6', '2', '2', '7'], ['7', '1', '7', '4', '7'], ['7', '1', '7', '1', '7'], ['5', '5', '7', '1', '1'],
  ['7', '4', '7', '1', '7'], ['7', '4', '7', '5', '7'], ['7', '1', '1', '1', '1'], ['7', '5', '7', '5', '7'], ['7', '5', '7', '1', '7']].map((r) => r.map(Number));
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => (buf.reduce((c, b) => CRC[(c ^ b) & 0xff] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
}
/** Chữ số 3×5 ô, mỗi ô rộng 3 px, cao 3 px (cao 15 px, gần cỡ chữ 14 px). */
function png(w, h, code) {
  const raw = Buffer.alloc((w * 3 + 1) * h, 0xff);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    if (y > 60 && y % 40 < 2) raw.fill(0xc8, y * (w * 3 + 1) + 1, (y + 1) * (w * 3 + 1));
  }
  [...code].forEach((d, i) => ROWS[Number(d)].forEach((bits, r) => [4, 2, 1].forEach((bit, c) => {
    if (bits & bit) for (let y = 0; y < 3; y++) raw.fill(0, (20 + r * 3 + y) * (w * 3 + 1) + 1 + (20 + i * 12 + c * 3) * 3, (20 + r * 3 + y) * (w * 3 + 1) + 1 + (20 + i * 12 + c * 3 + 3) * 3);
  })));
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ───────── Chạy CLI đi kèm SDK ─────────
const read = () => (fs.existsSync(RESULT) ? JSON.parse(fs.readFileSync(RESULT, 'utf8')) : { codes: {}, runs: [] });
const file = (w, h) => path.join(DIR, `anh-${w}x${h}.png`);
/** `exe` nằm trong gói của SDK mà app khoá, không dùng bản cài riêng trên máy. */
function cli(kind) {
  const name = kind === 'claude' ? '@anthropic-ai/claude-agent-sdk' : '@openai/codex-sdk';
  const sdk = createRequire(path.join(fs.realpathSync(path.resolve(`packages/providers/provider-${kind}/node_modules`, name)), 'package.json'));
  if (kind === 'claude') return [sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === 'win32' ? '.exe' : ''}`)];
  return [process.execPath, path.join(path.dirname(sdk.resolve('@openai/codex/package.json')), 'bin', 'codex.js')];
}
function run(kind, step, args, input) {
  turns[kind] += 1;
  if (!real) {
    console.log(`${kind} ${String(turns[kind]).padStart(2)} · ${step}: ${kind} ${args.map((a) => (a === '' ? '""' : a)).join(' ')}`);
    return { id: 'MA-PHIEN', text: '' };
  }
  const [exe, ...pre] = cli(kind);
  const p = spawnSync(exe, [...pre, ...args], { cwd: DIR, input, encoding: 'utf8', timeout: 300_000, maxBuffer: 64 << 20, windowsHide: true });
  const lines = (p.stdout ?? '').split('\n').flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  const out = kind === 'claude' ? claudeResult(lines) : codexResult(lines);
  const all = read();
  // Chỉ giữ dòng lỗi cuối: đầu ra đầy đủ có thể có thông tin tài khoản.
  all.runs.push({ kind, step, exit: p.status, ...out, ...(p.status === 0 ? {} : { error: (p.stderr ?? '').trim().split('\n').at(-1)?.slice(0, 300) }) });
  fs.writeFileSync(RESULT, JSON.stringify(all, null, 2));
  console.log(`${kind} ${turns[kind]} · ${step}: ${JSON.stringify(out.usage)} → ${out.text.slice(0, 80)}`);
  return out;
}
const claudeResult = (lines) => {
  const r = lines.findLast((l) => l.type === 'result') ?? {};
  return { id: r.session_id, text: String(r.result ?? ''), usage: r.usage, isError: r.is_error };
};
const codexResult = (lines) => ({
  id: lines.find((l) => l.type === 'thread.started')?.thread_id,
  text: String(lines.findLast((l) => l.type === 'item.completed' && l.item?.type === 'agent_message')?.item.text ?? ''),
  usage: lines.findLast((l) => l.type === 'turn.completed')?.usage,
});

const image = (size) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: real ? fs.readFileSync(file(...size)).toString('base64') : '…' } });
function claude(step, model, content, extra = []) {
  const line = JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null });
  const tools = extra.includes('--tools') ? [] : ['--tools', ''];
  return run('claude', step, ['-p', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json', '--setting-sources', '', '--strict-mcp-config', '--model', model, ...tools, ...extra], `${line}\n`);
}
const text = (t) => [{ type: 'text', text: t }];
const codexArgs = ['--json', '--skip-git-repo-check', '-c', 'sandbox_mode="read-only"'];
const thrice = (fn) => [1, 2, 3].map(fn);
const [, HD] = SIZES;

const PHASES = {
  'chuan-bi': () => {
    fs.mkdirSync(path.join(DIR, 'plugin', 'commands'), { recursive: true });
    fs.mkdirSync(path.join(DIR, 'plugin', '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(DIR, 'plugin', '.claude-plugin', 'plugin.json'), '{"name":"thu","version":"1.0.0"}\n');
    fs.writeFileSync(path.join(DIR, 'plugin', 'commands', 'ma.md'), `Bắt đầu câu trả lời bằng chữ LENH-DA-CHAY. ${ASK} $ARGUMENTS\n`);
    const all = read();
    for (const [w, h] of SIZES) {
      all.codes[`${w}x${h}`] = String(randomInt(10_000_000, 100_000_000));
      fs.writeFileSync(file(w, h), png(w, h, all.codes[`${w}x${h}`]));
    }
    fs.writeFileSync(RESULT, JSON.stringify(all, null, 2));
    console.log(`Đã tạo ba ảnh trong ${DIR}, chưa chạy lượt nào.`);
  },
  'claude-truoc': () => {
    const model = flag('model', 'opus');
    thrice(() => claude('1 không ảnh', model, text(ASK)));
    const kept = SIZES.flatMap((s) => thrice(() => ({ s, r: claude(`2 ảnh ${s.join('x')}`, model, [image(s), ...text(ASK)]) })));
    for (const { r } of kept.filter((k) => k.s === HD)) claude('4 chạy tiếp, không gửi lại ảnh', model, text('Nhắc lại mã trong ảnh.'), ['--resume', r.id]);
  },
  'codex-truoc': () => {
    const model = flag('model', '');
    const m = model ? ['-m', model] : [];
    thrice(() => run('codex', '6 không ảnh', ['exec', ...codexArgs, ...m, '-'], ASK));
    const kept = SIZES.flatMap((s) => thrice(() => ({ s, r: run('codex', `6 ảnh ${s.join('x')}`, ['exec', ...codexArgs, ...m, '-i', file(...s), '--', '-'], ASK) })));
    for (const { r } of kept.filter((k) => k.s === HD)) {
      run('codex', '7 chạy tiếp, không gửi lại ảnh', ['exec', 'resume', ...codexArgs, ...m, r.id, '-'], 'Nhắc lại mã trong ảnh.');
      run('codex', '7 chạy tiếp, thêm ảnh khác', ['exec', 'resume', ...codexArgs, ...m, '-i', file(...SIZES[0]), '--', r.id, '-'], `Ảnh mới: ${ASK}`);
    }
  },
  'claude-sau': () => {
    const model = flag('model', 'opus');
    for (const other of flag('models', 'sonnet,haiku,fable').split(',')) claude(`3 model ${other}`, other, [image(HD), ...text(ASK)]);
    thrice(() => claude('5 tự mở ảnh bằng Read', model, text(`Mở file ${path.basename(file(...HD))} trong thư mục này. ${ASK}`), ['--tools', 'Read', '--allowedTools', 'Read']));
    claude('9 lệnh /thu:ma, chữ trước ảnh', model, [...text('/thu:ma'), image(HD)], ['--plugin-dir', path.join(DIR, 'plugin')]);
    claude('9 lệnh /thu:ma, ảnh trước chữ', model, [image(HD), ...text('/thu:ma')], ['--plugin-dir', path.join(DIR, 'plugin')]);
    const old = real ? read().runs.find((r) => r.kind === 'claude' && r.step === '2 ảnh 1920x1080')?.id : 'MA-PHIEN';
    if (!old) throw new Error('chưa có phiên của bước 2, chạy claude-truoc trước');
    claude('10 nén', model, text('/compact'), ['--resume', old]);
    claude('10 hỏi lại sau khi nén', model, text('Nhắc lại mã trong ảnh.'), ['--resume', old]);
  },
  // Không tốn lượt nào. Chỉ in phiên bản và đã đăng nhập hay chưa, không in tên tài khoản.
  'kiem-tra': () => {
    for (const [kind, env, login] of [['claude', 'CLAUDE_CONFIG_DIR', ['auth', 'status']], ['codex', 'CODEX_HOME', ['login', 'status']]]) {
      const [exe, ...pre] = cli(kind);
      const call = (args) => spawnSync(exe, [...pre, ...args], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
      const version = (call(['--version']).stdout ?? '').trim();
      console.log(`${kind}: ${version || 'KHÔNG CHẠY ĐƯỢC'} · ${env} ${process.env[env] ? 'đã đặt' : 'CHƯA ĐẶT'} · ${process.env[env] && call(login).status === 0 ? 'đã đăng nhập' : 'CHƯA ĐĂNG NHẬP'}`);
    }
    console.log(cli('claude').join(' '));
    console.log(cli('codex').join(' '));
  },
  // Bước 8: không tốn lượt nào.
  'file-phien': () => {
    for (const [name, root] of [['Claude', process.env.CLAUDE_CONFIG_DIR], ['Codex', process.env.CODEX_HOME]]) {
      if (!root || !fs.existsSync(root)) continue;
      const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
      const rows = files.map((f) => ({ f, size: fs.statSync(f).size, body: fs.readFileSync(f) }));
      const sample = SIZES.map((s) => fs.readFileSync(file(...s)));
      const copies = rows.filter((r) => sample.some((png64) => r.body.includes(png64.subarray(0, 2048)) || r.body.includes(png64.toString('base64').slice(0, 2048))));
      console.log(`${name}: ${rows.length} file, ${copies.length} file có chứa ảnh`);
      for (const r of copies) console.log(`  ${path.relative(root, r.f)} · ${r.size} byte`);
    }
  },
};

const phaseFn = PHASES[phase];
if (!phaseFn) {
  console.error(`Dùng: node ${path.basename(process.argv[1])} ${Object.keys(PHASES).join(' | ')} [--chay-that] [--model=…] [--models=a,b]`);
  process.exit(2);
}
for (const [kind, env] of [['claude', 'CLAUDE_CONFIG_DIR'], ['codex', 'CODEX_HOME']]) {
  if (real && phase.startsWith(kind) && !process.env[env]) throw new Error(`Chưa đặt ${env}: phải dùng thư mục thử, không dùng thư mục đăng nhập thường ngày`);
}
phaseFn();
if (turns.claude + turns.codex > 0) console.log(`\nTổng: ${turns.claude} lượt Claude, ${turns.codex} lượt Codex${real ? '' : ' (chưa chạy lượt nào)'}.`);
