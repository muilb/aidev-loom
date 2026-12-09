// Spike S5 — entry của utilityProcess (vai trò "engine", 01 §2). Chạy kịch bản rồi gửi báo cáo về main qua parentPort.
import { parseArgs, runSuite } from '../suite.ts';

const report = await runSuite({ ...parseArgs(process.argv.slice(2)), label: 'electron-utility' });
process.parentPort.postMessage(report);
