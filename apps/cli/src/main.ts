// Điểm vào `aidev-cli`: `node apps/cli/src/main.ts run <workflowId> …` | `resume <sessionId>` | `decide eval <dataset>` (Node ≥ 22.18 chạy thẳng
// TypeScript). Cần `AIDEV_HOME` riêng; `AIDEV_AUDIT_KEY_HEX` tuỳ chọn. Không in giá trị biến môi trường nào.
// Engine khởi động TRƯỚC khi báo lỗi tham số: thư mục của app desktop (`audit-keys.json`) bị từ chối với mọi lệnh (INV-10).
import fs from 'node:fs';
import { type FakeScriptSpec, parseFakeScript } from '@aidev/engine-host';
import { parseCliArgs } from './args.ts';
import { startCliEngine } from './engine.ts';
import { EXIT_FAILED, EXIT_INPUT, runCli } from './run.ts';

const fail = (error: string, err: unknown) =>
  process.stderr.write(`${JSON.stringify({ error, message: err instanceof Error ? err.message : String(err) })}\n`);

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
    return await runCli(argv, cli.api, { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) }, cli.evaluator);
  } catch (err) {
    fail('engine_start', err);
    return EXIT_FAILED;
  } finally {
    await cli?.close();
  }
}

process.exitCode = await main();
