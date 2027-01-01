// Điểm vào `aidev-cli`: `node apps/cli/src/main.ts run <workflowId> …` | `resume <sessionId>` | `decide eval <dataset>` | `memory lint` | `memory eval` | `verify` (Node ≥ 22.18 chạy thẳng
// TypeScript). Cần `AIDEV_HOME` riêng; `AIDEV_AUDIT_KEY_HEX` tuỳ chọn. Không in giá trị biến môi trường nào.
// Engine khởi động TRƯỚC khi báo lỗi tham số: thư mục của app desktop (`audit-keys.json`) bị từ chối với mọi lệnh (INV-10).
// Riêng `memory lint` và `verify` chỉ đọc git, không mở engine và không đụng `AIDEV_HOME`.
import fs from 'node:fs';
import { type FakeScriptSpec, parseFakeScript } from '@aidev/engine-host';
import { parseCliArgs } from './args.ts';
import { startCliEngine } from './engine.ts';
import { isMemoryLint, plain, runMemoryLint } from './memory-lint.ts';
import { EXIT_FAILED, EXIT_INPUT, runCli, type RunIo } from './run.ts';
import { runVerify } from './verify.ts';

const fail = (error: string, err: unknown) =>
  process.stderr.write(`${JSON.stringify({ error, message: plain(err instanceof Error ? err.message : String(err)) })}\n`);

const IO: RunIo = { out: (l) => void process.stdout.write(`${l}\n`), err: (l) => void process.stderr.write(`${l}\n`) };

/** Tuỳ chọn provider giả lấy từ tham số; tham số sai → mặc định (runCli báo lỗi sau). */
function fakeOptions(argv: readonly string[]): { fakeAgent: boolean; fakeScriptFile?: string } {
  try {
    const a = parseCliArgs(argv);
    return { fakeAgent: a.fakeAgent, ...(a.fakeScript !== undefined ? { fakeScriptFile: a.fakeScript } : {}) };
  } catch {
    return { fakeAgent: false };
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (isMemoryLint(argv)) return runMemoryLint(argv, IO);
  if (argv[0] === 'verify') return runVerify(argv, IO);
  const fake = fakeOptions(argv);
  let fakeScript: FakeScriptSpec | undefined;
  if (fake.fakeScriptFile !== undefined) {
    try {
      fakeScript = parseFakeScript(fs.readFileSync(fake.fakeScriptFile, 'utf8'));
    } catch (err) {
      fail('invalid_fake_script', err);
      return EXIT_INPUT;
    }
  }
  let cli: Awaited<ReturnType<typeof startCliEngine>> | undefined;
  try {
    cli = await startCliEngine({ env: process.env, fakeAgent: fake.fakeAgent, ...(fakeScript ? { fakeScript } : {}) });
    return await runCli(argv, cli.api, IO, cli.evaluator);
  } catch (err) {
    fail('engine_start', err);
    return EXIT_FAILED;
  } finally {
    await cli?.close();
  }
}

process.exitCode = await main();
