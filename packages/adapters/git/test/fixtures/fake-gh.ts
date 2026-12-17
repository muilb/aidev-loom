// `gh` giả cho test (plan F10 Q8): không mạng, không tài khoản. Đối số 1 là file cấu hình JSON do test ghi; ghi lại
// đối số + stdin vào `log` (JSON mỗi dòng). Shim `.cmd` / `.sh` gọi file này được sinh lúc chạy test, không commit.
import fs from 'node:fs';

interface FakeGhConfig {
  log: string;
  labels?: string[];
  login?: string;
  /** `pr create` trả exit 1 (vd chưa đăng nhập). */
  fail?: boolean;
  /** `pr create` báo PR đã có (exit 1), như `gh` thật khi chạy lại. */
  exists?: boolean;
  url?: string;
  prs?: { headRefName: string; state: string; isCrossRepository?: boolean; url?: string }[];
  listFail?: boolean;
}

const [cfgPath = '', ...args] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FakeGhConfig;
const stdin = args.includes('--body-file=-') ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(cfg.log, `${JSON.stringify({ args, stdin })}\n`);

const cmd = args.slice(0, 2).join(' ');
if (cmd === 'label list') {
  process.stdout.write((cfg.labels ?? []).map((l) => `${l}\n`).join(''));
} else if (cmd === 'api user') {
  if (cfg.login) process.stdout.write(`${cfg.login}\n`);
  else process.exitCode = 1;
} else if (cmd === 'pr create') {
  if (cfg.exists) {
    process.stderr.write('a pull request for branch "x" into branch "y" already exists:\nhttps://github.example/o/r/pull/3\n');
    process.exitCode = 1;
  } else if (cfg.fail) {
    process.stderr.write('To get started with GitHub CLI, please run:  gh auth login\n');
    process.exitCode = 1;
  } else {
    process.stdout.write(`Creating pull request\n${cfg.url ?? 'https://github.example/o/r/pull/7'}\n`);
  }
} else if (cmd === 'pr list') {
  if (cfg.listFail) process.exitCode = 1;
  else {
    const head = args.find((a) => a.startsWith('--head='))?.slice('--head='.length);
    const open = args.includes('open');
    const rows = (cfg.prs ?? []).filter((p) => (head === undefined || p.headRefName === head) && (!open || p.state === 'OPEN'));
    process.stdout.write(JSON.stringify(rows.map((p) => ({ isCrossRepository: false, ...p }))));
  }
} else {
  process.stderr.write(`fake gh: không hỗ trợ ${cmd}\n`);
  process.exitCode = 2;
}
