// Entry headless: Engine API dạng NDJSON trên stdin / stdout (test, CI; aidev-cli dùng startHeadless trực tiếp).
// Cần `AIDEV_HOME` riêng; khoá audit từ `AIDEV_AUDIT_KEY_HEX` (ADR-007 Quyết định 8). Log lỗi ra stderr, đã che secret.
import path from 'node:path';
import { startHeadless } from '../headless.ts';
import { safeMessage } from '../router.ts';

const home = process.env['AIDEV_HOME'];
if (!home) {
  process.stderr.write('engine-host: cần biến AIDEV_HOME (thư mục dữ liệu riêng cho headless)\n');
  process.exit(2);
}
const log = (err: unknown) => process.stderr.write(`engine-host: ${safeMessage(err)}\n`);
try {
  const { done } = await startHeadless({ aidevHome: path.resolve(home), env: process.env, input: process.stdin, output: process.stdout, onError: log });
  await done;
} catch (err) {
  log(err);
  process.exitCode = 1;
}
