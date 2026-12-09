// Guard mẫu (02 §7.3): chặn mọi đường dẫn chứa "customer-data". Hai chế độ:
//   node no-customer-data.ts            → spawn: đọc 1 JSON từ stdin, trả qua exit code / stdout
//   node no-customer-data.ts --lines    → persistent: JSON-lines {id,...} → {id,decision,reason}
// Biến thể `--hang` (không bao giờ trả lời) và `--garbage` (stdout sai) để test fail-closed (INV-14).
import { createInterface } from 'node:readline';

interface Req {
  id?: number;
  paths?: unknown;
  input?: unknown;
}

function decide(req: Req): { decision: 'deny'; reason: string } | null {
  const hay = JSON.stringify(req.paths ?? []) + JSON.stringify(req.input ?? {});
  if (/customer-data/i.test(hay)) return { decision: 'deny', reason: 'no-customer-data: không đọc dữ liệu khách hàng' };
  return null;
}

const argv = process.argv.slice(2);
if (argv.includes('--hang')) {
  setInterval(() => undefined, 1000);
} else if (argv.includes('--lines')) {
  createInterface({ input: process.stdin }).on('line', (line) => {
    let req: Req;
    try {
      req = JSON.parse(line) as Req;
    } catch {
      return;
    }
    process.stdout.write(JSON.stringify({ id: req.id, ...(decide(req) ?? { decision: 'allow' }) }) + '\n');
  });
} else {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d: string) => (buf += d));
  process.stdin.on('end', () => {
    if (argv.includes('--garbage')) {
      process.stdout.write('not json');
      return;
    }
    const d = decide(JSON.parse(buf) as Req);
    if (d) {
      process.stderr.write(d.reason);
      process.exit(2);
    }
  });
}
