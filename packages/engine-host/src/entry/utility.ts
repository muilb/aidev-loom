// Entry của engine trong Electron utilityProcess — desktop bundle file này bằng esbuild thành `engine.mjs` (ESM),
// để `better-sqlite3` là `external` (native, ADR-005). Không import gì từ gói electron.
import { safeMessage } from '../router.ts';
import { type ParentPortLike, runUtilityProcess } from '../utility.ts';

const parent = (process as { parentPort?: ParentPortLike }).parentPort;
if (!parent) {
  process.stderr.write('engine-host: thiếu process.parentPort — entry này chỉ chạy trong Electron utilityProcess\n');
  process.exit(2);
}
runUtilityProcess(parent, {
  exit: (code) => process.exit(code),
  onError: (err) => process.stderr.write(`engine-host: ${safeMessage(err)}\n`),
});
