// Điểm vào `aidev-cli`: `node apps/cli/src/main.ts run <workflowId> …` (Node ≥ 22.18 chạy thẳng TypeScript).
// Cần `AIDEV_HOME` riêng; `AIDEV_AUDIT_KEY_HEX` tuỳ chọn. Không in giá trị biến môi trường nào.
import { startCliEngine } from './engine.ts';
import { EXIT_FAILED, runCli } from './run.ts';

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  let cli: Awaited<ReturnType<typeof startCliEngine>> | undefined;
  try {
    cli = await startCliEngine({ env: process.env, fakeAgent: argv.includes('--fake-agent') });
    return await runCli(argv, cli.api, { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) });
  } catch (err) {
    process.stderr.write(`${JSON.stringify({ error: 'engine_start', message: err instanceof Error ? err.message : String(err) })}\n`);
    return EXIT_FAILED;
  } finally {
    await cli?.close();
  }
}

process.exitCode = await main();
