// Spike S5 — đo trong Node thuần (giống `aidev-cli` headless). `node src/run-node.ts [--rows N] [--tx N] [--drivers a,b]`.
import { parseArgs, runSuite } from './suite.ts';

const report = await runSuite({ ...parseArgs(process.argv.slice(2)), label: 'node' });
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
