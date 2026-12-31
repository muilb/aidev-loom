// Trạm tin thật cho E2E của bảng việc (F17, T-17-33). Chạy bằng đúng dòng lệnh của người giữ trạm, ở một tiến trình riêng: phần khác
// không được import `apps/station` (01 §3.1), và app với trạm phải gặp nhau qua HTTPS như máy thật.
// File này không khớp `*.e2e.ts` nên Playwright không chạy nó như test.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp } from './packaged.ts';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'station', 'src', 'cli', 'main.ts');
const START_MS = 30_000;

export interface Station {
  address: string;
  /** Dấu nhận dạng, liền một dải; dòng lệnh in thành từng nhóm bốn ký tự. */
  fingerprint: string;
  /** `station invite <tên>`; trả mã mời. */
  invite(name: string): string;
  /** Các dòng của `station devices`. */
  devices(): string;
}

/** Giá trị sau nhãn `label` ở đầu một dòng. Test đọc địa chỉ, dấu nhận dạng và mã mời qua chữ tiếng Việt mà lệnh trạm in ra: đổi chữ ở đó thì đổi ở đây.
 * Chờ hết dòng, vì chữ có thể tới làm nhiều lần. */
const field = (out: string, label: string): string | undefined => new RegExp(`^${label}: (\\S.*?)\\s*\\n`, 'm').exec(out)?.[1];

function started(child: ChildProcess): Promise<{ address: string; fingerprint: string }> {
  return new Promise((resolve, reject) => {
    let out = '';
    const fail = (why: string) => reject(new Error(`trạm không chạy (${why}): ${out}`));
    const timer = setTimeout(() => fail('quá hạn'), START_MS);
    child.once('exit', (code) => (clearTimeout(timer), fail(`thoát ${code}`)));
    child.stderr?.setEncoding('utf8').on('data', (s: string) => (out += s));
    child.stdout?.setEncoding('utf8').on('data', (s: string) => {
      out += s;
      const [address, fingerprint] = [field(out, 'Địa chỉ'), field(out, 'Dấu nhận dạng')?.replace(/\s/g, '')];
      if (address && fingerprint) resolve((clearTimeout(timer), { address, fingerprint }));
    });
  });
}

/** Lệnh dừng của mọi trạm đã bật. */
const running = new Set<() => Promise<void>>();
/** Dừng mọi trạm; gọi trong `afterEach`, để app không mở được thì trạm cũng không sót lại. */
export async function stopStations(): Promise<void> {
  const stops = [...running];
  running.clear();
  await Promise.all(stops.map((stop) => stop()));
}

/** Trạm trên 127.0.0.1, cổng do hệ điều hành chọn, thư mục dữ liệu tạm. */
export async function startStation(name: string): Promise<Station> {
  const dir = path.join(tmp('aidev-station-'), 'data');
  const run = (...args: string[]) => execFileSync(process.execPath, [CLI, ...args, '--data', dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  run('init', '--name', name, '--host', '127.0.0.1', '--port', '0');
  const child = spawn(process.execPath, [CLI, 'start', '--data', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((done) => child.once('exit', done));
    child.kill();
    await gone;
  };
  running.add(stop);
  return {
    ...(await started(child)),
    devices: () => run('devices'),
    invite(member) {
      const code = field(run('invite', member), `Mã mời cho ${member}`);
      if (!code) throw new Error('trạm không trả mã mời');
      return code;
    },
  };
}
