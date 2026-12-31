// AC-17-33 (thư mục dữ liệu), F17 R2b, R32b, R35. Phần quyền chạy bằng công cụ thật của hệ điều hành, trên cả Windows và Linux.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isPrivateAddress, localAddresses, stationUrl } from '../../src/setup/address.ts';
import { type StationConfig, assertOutsideProgram, createHome, openHome, renewCert } from '../../src/setup/home.ts';
import { NotPrivateError, assertPrivate, isPrivateSddl } from '../../src/setup/private-path.ts';
import { openToEveryone, shortName, tempPath } from './temp.ts';

const CONFIG: StationConfig = { name: 'Trạm của nhóm', host: '192.168.1.20', port: 7443, allowPublicAddress: false };
const problem = (code: string) => expect.objectContaining({ problem: code });
function created(config = CONFIG): string {
  const dir = tempPath();
  createHome(dir, config, Date.now());
  return dir;
}
function opened(dir: string) {
  const { db, ...home } = openHome(dir, Date.now());
  db.close();
  return home;
}

describe('AC-17-33: quyền thư mục dữ liệu', () => {
  it('thư mục trạm tạo ra và mọi file trong đó chỉ tài khoản này và quản trị viên đọc được; mở lại thì dùng tiếp', () => {
    const dir = created();
    expect(() => assertPrivate(dir)).not.toThrow();
    expect(() => assertPrivate(path.join(dir, 'cert-and-key.pem'))).not.toThrow();
    expect(opened(dir).config).toEqual(CONFIG);
    expect(opened(dir).cert).toEqual(opened(dir).cert);
  });

  it.skipIf(process.platform === 'win32')('Linux: thư mục trống có sẵn mà ai cũng đọc được → tạo trạm thì siết lại', () => {
    const dir = tempPath();
    fs.mkdirSync(dir);
    fs.chmodSync(dir, 0o755);
    createHome(dir, CONFIG, Date.now());
    expect(() => opened(dir)).not.toThrow();
  });

  it('Windows: thư mục có sẵn, kể cả trống → không nhận, không ghi gì vào đó; thư mục trạm tự tạo thì dùng được', () => {
    const dir = tempPath();
    fs.mkdirSync(dir);
    const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    try {
      expect(() => createHome(dir, CONFIG, Date.now())).toThrow(problem('dir_exists'));
    } finally {
      platform.mockRestore();
    }
    expect(fs.readdirSync(dir)).toEqual([]);
    fs.rmdirSync(dir);
    createHome(dir, CONFIG, Date.now());
    expect(() => opened(dir)).not.toThrow();
  });

  it('mở quyền thư mục, hoặc riêng file khoá, cho người khác → không mở trạm, nói đúng chỗ nào', () => {
    const [byDir, byKey] = [created(), created()];
    openToEveryone(byDir);
    expect(() => opened(byDir)).toThrow(NotPrivateError);
    expect(() => renewCert(byDir, Date.now())).toThrow(NotPrivateError);
    const key = path.join(byKey, 'cert-and-key.pem');
    openToEveryone(key);
    expect(() => opened(byKey)).toThrow(expect.objectContaining({ target: key }));
  });

  it('đọc danh sách quyền của Windows: chỉ nhận tài khoản này, SYSTEM và quản trị viên', () => {
    const me = 'S-1-5-21-1-2-3-1001';
    const owner = `(A;OICI;FA;;;${me})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)`;
    const check = (sddl: string, user = me) => isPrivateSddl(sddl, user);
    expect([`D:PAI${owner}`, `D:AI${owner}`, `D:P(D;;FA;;;WD)${owner}`, `D:P${owner}(A;;FA;;;LA)\r`].map((s) => check(s))).toEqual([true, true, true, true]);
    expect(check('D:P(A;;FA;;;NS)', 'S-1-5-20')).toBe(true);
    for (const bad of [
      `D:P${owner}(A;;0x1200a9;;;BU)`, `D:P${owner}(A;;FR;;;S-1-5-21-1-2-3-1002)`, `D:P${owner}(XA;;FR;;;WD;(x))`, 'D:NO_ACCESS_CONTROL', 'D:P', '', `D:P${owner}(A;;FR`,
    ]) expect(check(bad), bad).toBe(false);
  });
});

describe('tạo và mở thư mục dữ liệu', () => {
  it('không tạo đè lên trạm đã có, không đụng vào thư mục đang có file khác; chưa tạo thì không mở được', () => {
    expect(() => createHome(created(), CONFIG, 0)).toThrow(problem('exists'));
    const used = tempPath();
    fs.mkdirSync(used);
    fs.writeFileSync(path.join(used, 'ghi-chu.txt'), 'x');
    expect(() => createHome(used, CONFIG, 0)).toThrow(problem('not_empty'));
    expect(fs.readdirSync(used)).toEqual(['ghi-chu.txt']);
    expect(() => opened(tempPath())).toThrow(problem('missing'));
    expect(() => renewCert(tempPath(), 0)).toThrow(problem('missing'));
  });

  it('R2b: tạo lại chứng chỉ → dấu mới, dữ liệu và cấu hình giữ nguyên; mất chứng chỉ → báo rõ, tạo lại được', () => {
    const dir = created();
    const before = opened(dir);
    const renewed = renewCert(dir, Date.now());
    expect(renewed.fingerprint).not.toBe(before.cert.fingerprint);
    expect(opened(dir)).toEqual({ ...before, cert: expect.objectContaining({ fingerprint: renewed.fingerprint }) });
    fs.rmSync(path.join(dir, 'cert-and-key.pem'));
    expect(() => opened(dir)).toThrow(problem('cert_invalid'));
    renewCert(dir, Date.now());
    expect(opened(dir).config).toEqual(CONFIG);
  });
});

describe('thư mục sao lưu', () => {
  it('mặc định nằm cạnh thư mục dữ liệu; nằm trong thư mục dữ liệu hoặc không phải đường dẫn đầy đủ → từ chối', () => {
    const dir = created();
    expect(opened(dir).backupDir).toBe(`${dir}-backup`);
    const inside = tempPath();
    for (const backupDir of [inside, path.join(inside, 'sao-luu'), 'sao-luu']) {
      expect(() => createHome(inside, { ...CONFIG, backupDir }, 0), backupDir).toThrow(problem('backup_dir_invalid'));
    }
  });

  it('dữ liệu hoặc bản sao lưu nằm trong thư mục chương trình → từ chối, không tạo gì; tên chỉ giống phần đầu thì được', () => {
    const program = tempPath('chương trình');
    const outside = tempPath();
    for (const [dir, backupDir] of [[program, outside], [path.join(program, 'dữ liệu'), outside], [path.join(program, '..dữ liệu'), outside], [outside, path.join(program, 'sao lưu')]] as const) {
      expect(() => createHome(dir, { ...CONFIG, backupDir }, 0, program), `${dir} ${backupDir}`).toThrow(problem('inside_program'));
    }
    expect([program, outside].some((d) => fs.existsSync(d))).toBe(false);
    createHome(`${program}-data`, CONFIG, 0, program);
    expect(fs.existsSync(`${program}-data`)).toBe(true);
  });

  it('đi qua liên kết mà vào trong thư mục chương trình → từ chối, kể cả khi phần cuối chưa có; liên kết ra ngoài thì được', () => {
    const [program, outside, links] = [tempPath('chương trình'), tempPath('ngoài'), tempPath('liên kết')];
    for (const d of [program, outside, links]) fs.mkdirSync(d);
    const link = (name: string, target: string): string => {
      fs.symlinkSync(target, path.join(links, name), 'junction');
      return path.join(links, name);
    };
    const [toProgram, toOutside] = [link('vào', program), link('ra', outside)];
    for (const inside of [toProgram, path.join(toProgram, 'chưa có', 'sâu')]) {
      expect(() => assertOutsideProgram(inside, outside, program), inside).toThrow(problem('inside_program'));
      expect(() => assertOutsideProgram(outside, inside, program), inside).toThrow(problem('inside_program'));
    }
    // Chương trình được gọi qua liên kết, dữ liệu ghi bằng đường dẫn thật.
    expect(() => assertOutsideProgram(path.join(program, 'dữ liệu'), outside, toProgram)).toThrow(problem('inside_program'));
    expect(() => assertOutsideProgram(path.join(toOutside, 'dữ liệu'), outside, program)).not.toThrow();
  });

  it.runIf(process.platform === 'win32')('viết bằng tên ngắn 8.3 → vẫn nhận ra thư mục chương trình', { timeout: 60_000 }, (ctx) => {
    const program = tempPath('Chuong trinh tram');
    fs.mkdirSync(program);
    const short = shortName(program);
    if (!short.includes('~')) ctx.skip('ổ đĩa này không tạo tên ngắn');
    const [long, outside] = [fs.realpathSync.native(program), tempPath('ngoài')];
    expect(short.toLowerCase()).not.toBe(long.toLowerCase());
    expect(() => assertOutsideProgram(path.join(short, 'du lieu'), outside, long)).toThrow(problem('inside_program'));
    expect(() => assertOutsideProgram(outside, path.join(short, 'sao luu'), long)).toThrow(problem('inside_program'));
    expect(() => assertOutsideProgram(path.join(long, 'du lieu'), outside, short)).toThrow(problem('inside_program'));
    expect(() => assertOutsideProgram(outside, outside, short)).not.toThrow();
  });

  it('mất file dữ liệu → báo rõ, không tự tạo một trạm trống', () => {
    const dir = created();
    fs.rmSync(path.join(dir, 'station.db'));
    expect(() => opened(dir)).toThrow(problem('db_missing'));
    expect(fs.existsSync(path.join(dir, 'station.db'))).toBe(false);
  });
});

describe('R35: địa chỉ nghe', () => {
  it('nhận mạng nội bộ và mạng riêng ảo; từ chối địa chỉ ngoài, "mọi địa chỉ" và tên máy', () => {
    const inside = ['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.5', '100.64.0.1', '127.0.0.1', '::1', 'fd12::1', '::ffff:10.0.0.1'];
    const outside = ['0.0.0.0', '::', '8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '2001:db8::1', 'localhost', ''];
    expect(inside.filter((a) => !isPrivateAddress(a))).toEqual([]);
    expect(outside.filter(isPrivateAddress)).toEqual([]);
  });

  it('địa chỉ ngoài phải khai báo rõ; sửa tay file cấu hình cũng không lách được', () => {
    expect(() => created({ ...CONFIG, host: '0.0.0.0' })).toThrow(problem('public_address'));
    const dir = created({ ...CONFIG, host: '0.0.0.0', allowPublicAddress: true });
    expect(opened(dir).config.host).toBe('0.0.0.0');
    const file = path.join(dir, 'station.json');
    for (const [content, code] of [
      [JSON.stringify({ ...CONFIG, host: '8.8.8.8' }), 'public_address'], [JSON.stringify({ ...CONFIG, host: '8.8.8.8', allowPublicAddress: 'true' }), 'public_address'],
      [JSON.stringify({ ...CONFIG, host: 'tram.local' }), 'config_invalid'], [JSON.stringify({ ...CONFIG, port: 70_000 }), 'config_invalid'],
      [JSON.stringify({ ...CONFIG, name: '' }), 'config_invalid'], ['null', 'config_invalid'], ['{', 'config_invalid'],
    ] as const) {
      fs.writeFileSync(file, content);
      expect(() => opened(dir), content).toThrow(problem(code));
    }
  });

  it('chọn sẵn địa chỉ nội bộ của máy; địa chỉ IPv6 có ngoặc trong đường dẫn', () => {
    const at = (address: string, internal = false, family: 'IPv4' | 'IPv6' = 'IPv4') => ({ address, internal, family }) as never;
    expect(localAddresses({ lo: [at('127.0.0.1', true)], wan: [at('8.8.8.8')], eth: [at('fd12::1', false, 'IPv6'), at('192.168.1.20')], tun: undefined })).toEqual(['192.168.1.20']);
    expect([stationUrl('10.0.0.2', 7443), stationUrl('fd12::1', 7443)]).toEqual(['https://10.0.0.2:7443', 'https://[fd12::1]:7443']);
  });
});
