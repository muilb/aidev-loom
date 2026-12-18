// Fixture guard script (T-06-24). Chế độ theo argv[2]:
//   persistent <pidFile>  → JSON-lines: tool "Read" → deny "x"; tool "Hang" → không trả lời; tool "Bad" → in dòng sai;
//                            tool "Die" → thoát; tool "WrongId" → trả id khác; tool "Env" → deny với lý do = cwd + tên env;
//                            còn lại → allow. Ghi pid vào pidFile mỗi lần khởi động.
//   spawn-ok | spawn-json-deny | spawn-exit2 | spawn-exit1 | spawn-bad | spawn-hang | spawn-echo
import fs from 'node:fs';
import readline from 'node:readline';

const [mode = '', pidFile] = process.argv.slice(2);

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let s = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c: string) => (s += c));
    process.stdin.on('end', () => resolve(s));
  });
}

if (mode === 'persistent') {
  if (pidFile) fs.appendFileSync(pidFile, `${process.pid}\n`);
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const req = JSON.parse(line) as { id: number; tool: string };
    const reply = (o: object): boolean => process.stdout.write(`${JSON.stringify({ id: req.id, ...o })}\n`);
    if (req.tool === 'Read') reply({ decision: 'deny', reason: 'x' });
    else if (req.tool === 'Hang') return;
    else if (req.tool === 'Bad') process.stdout.write('không phải json\n');
    else if (req.tool === 'Die') process.exit(1);
    else if (req.tool === 'WrongId') process.stdout.write(`${JSON.stringify({ id: req.id + 1000, decision: 'allow' })}\n`);
    else if (req.tool === 'Env') reply({ decision: 'deny', reason: JSON.stringify({ cwd: process.cwd(), env: Object.keys(process.env) }) });
    else reply({ decision: 'allow' });
  });
} else {
  const input = await readStdin();
  if (mode === 'spawn-ok') process.exit(0);
  if (mode === 'spawn-json-deny') process.stdout.write(JSON.stringify({ decision: 'deny', reason: 'không cho' }));
  if (mode === 'spawn-exit2') {
    process.stderr.write('lý do từ stderr');
    process.exit(2);
  }
  if (mode === 'spawn-exit1') process.exit(1);
  if (mode === 'spawn-bad') process.stdout.write('{decision');
  if (mode === 'spawn-hang') setInterval(() => undefined, 1000);
  if (mode === 'spawn-echo') process.stdout.write(JSON.stringify({ decision: 'deny', reason: input.trim() }));
}
