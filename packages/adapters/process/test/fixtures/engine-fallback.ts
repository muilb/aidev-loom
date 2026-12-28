// Fixture T-08-19: "engine" không nạp được koffi (như khi phần mềm diệt virus chặn) → phải dùng `taskkill`. Chạy một check qua
// cmd.exe (cmd → node → node), chờ cây dựng xong rồi thoát theo <mode>:
//   abort-exit: huỷ rồi `process.exit` ngay (Thoát ngay) | exit: `process.exit` mà không huỷ
//   close: huỷ, `finishTreeKills()` rồi bị kill cứng, không qua `exit` (app thoát xong thì Electron có thể giết engine).
// Ghi cảnh báo dự phòng ra stdout dạng JSON.
import Module from 'node:module';
import path from 'node:path';
import { createProcessRunner, finishTreeKills, onTreeKillFallback } from '../../src/index.ts';
import { waitPids } from '../helpers.ts';

type Load = (request: string, ...rest: unknown[]) => unknown;
const loader = Module as unknown as { _load: Load };
const load = loader._load;
loader._load = (request, ...rest) => {
  if (request === 'koffi') throw new Error('koffi bị chặn (fixture)\nRequire stack:\n- x');
  return load(request, ...rest);
};

const [mode = '', pidfile = ''] = process.argv.slice(2);
const runner = createProcessRunner();
onTreeKillFallback((f) => process.stdout.write(`${JSON.stringify(f)}\n`));
const ac = new AbortController();
const chain = path.join(import.meta.dirname, 'chain.ts');
void runner.runShell({ commandLine: `"${process.execPath}" "${chain}" 1 "${pidfile}" tree`, cwd: import.meta.dirname, timeoutMs: 600_000, signal: ac.signal });
await waitPids(pidfile, 2);
if (mode !== 'exit') ac.abort();
if (mode === 'close') {
  const ok = finishTreeKills();
  process.stdout.write(`${JSON.stringify({ finished: ok })}\n`, () => process.kill(process.pid, 'SIGKILL'));
} else {
  process.exit(0);
}
