import { spawn } from 'node:child_process';
import fs from 'node:fs';
const c = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
fs.writeFileSync(process.argv[2] ?? '', `${process.pid} ${c.pid}`);
setInterval(() => undefined, 1000);
