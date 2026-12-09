// Fixture: "engine" giả — chạy chain.ts qua ProcessRunner rồi treo; test kill engine để mô phỏng crash.
import path from 'node:path';
import { createProcessRunner } from '../../src/index.ts';

const [pidfile = ''] = process.argv.slice(2);
const chain = path.join(import.meta.dirname, 'chain.ts');
const runner = createProcessRunner();
void runner.run({ command: process.execPath, args: [chain, '3', pidfile, 'orphan'], cwd: import.meta.dirname, timeoutMs: 600_000 });
setInterval(() => undefined, 1000);
