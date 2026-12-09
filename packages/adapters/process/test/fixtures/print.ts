// Fixture: in argv / env / sinh output theo lệnh.
//   print.ts argv …          → JSON argv
//   print.ts env             → JSON tên biến env
//   print.ts bytes <n> <code> → ghi n byte ra stdout rồi process.exit(code) ngay (không chờ flush)
const [cmd = '', ...rest] = process.argv.slice(2);
if (cmd === 'argv') process.stdout.write(JSON.stringify(rest));
if (cmd === 'env') process.stdout.write(JSON.stringify(Object.keys(process.env).sort()));
if (cmd === 'bytes') {
  const n = Number(rest[0] ?? '0');
  const chunk = 'x'.repeat(64 * 1024);
  for (let left = n; left > 0; left -= chunk.length) process.stdout.write(chunk.slice(0, Math.min(left, chunk.length)));
  process.stdout.write('END');
  process.exit(Number(rest[1] ?? '0'));
}
