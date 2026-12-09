// Fixture: cây tiến trình node sâu <depth>, mỗi process ghi pid vào <pidfile> rồi sống mãi.
// mode: tree (bình thường) | orphan (tầng giữa thoát → cháu mất cha) | detached (con `detached`)
//       | background (gốc sinh con detached rồi thoát ngay, exit 0).
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const [depthArg = '0', pidfile = '', mode = 'tree'] = process.argv.slice(2);
const depth = Number(depthArg);
const self = process.argv[1] ?? '';
appendFileSync(pidfile, `${process.pid}\n`);
if (depth > 0) {
  const detached = mode !== 'tree';
  const c = spawn(process.execPath, [self, String(depth - 1), pidfile, mode === 'background' ? 'tree' : mode], {
    stdio: 'ignore',
    detached,
    windowsHide: true,
  });
  if (detached) c.unref();
  if (mode === 'orphan' && depth === 2) setTimeout(() => process.exit(0), 200);
  if (mode === 'background') setTimeout(() => process.exit(0), 300);
}
setInterval(() => undefined, 1000);
