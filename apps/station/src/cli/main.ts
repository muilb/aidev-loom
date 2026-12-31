// Điểm chạy của trạm: `node apps/station/src/cli/main.ts <lệnh>`.
import { lastLaunch } from '../setup/last-launch.ts';
import { runCli } from './run.ts';

const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());
process.exitCode = await runCli(process.argv.slice(2), {
  env: process.env, stop: stop.signal, lastLaunch: (dir) => lastLaunch(dir),
  print: (line) => void process.stdout.write(`${line}\n`),
  printError: (line) => void process.stderr.write(`${line}\n`),
});
