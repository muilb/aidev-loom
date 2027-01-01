// T-08-30: ghi `.aidev/checks.yaml` vào thư mục repo với file và git thật (F08 R16, AC-08-17).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checksFilePort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const YAML = 'schema: aidev/checks@1\r\nchecks:\n  unit: { run: "chạy thử", timeout: 60 }\n';
const port = checksFilePort();

function repo() {
  const dir = path.join(tempHome('aidev lưu check '), 'dự án');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'một');
  return { dir, aidev: path.join(dir, '.aidev'), file: path.join(dir, '.aidev', 'checks.yaml') };
}
afterEach(() => void vi.restoreAllMocks());

describe('checksFilePort (F08 R16)', () => {
  it('AC-08-17: file trùng từng byte với bản nháp; git chỉ thấy đúng file mới chưa theo dõi, không commit, không stage', () => {
    const { dir, file } = repo();
    const head = git(dir, 'rev-parse', 'HEAD');
    expect(port.existing(dir)).toBeNull();
    expect(port.create(dir, YAML)).toBe('created');
    expect(fs.readFileSync(file).equals(Buffer.from(YAML, 'utf8'))).toBe(true);
    expect(git(dir, 'status', '--porcelain', '-uall')).toBe('?? .aidev/checks.yaml');
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(port.existing(dir)).toBe('.aidev/checks.yaml');
  });

  it('AC-08-17: file đã có, dù chưa commit → exists, file cũ nguyên vẹn; file khác trong .aidev không bị đụng', () => {
    const { dir, aidev, file } = repo();
    fs.mkdirSync(aidev);
    fs.writeFileSync(path.join(aidev, 'project.yaml'), 'giữ nguyên');
    expect(port.create(dir, YAML)).toBe('created');
    expect(port.create(dir, 'khác')).toBe('exists');
    expect(fs.readFileSync(file, 'utf8')).toBe(YAML);
    expect(fs.readFileSync(path.join(aidev, 'project.yaml'), 'utf8')).toBe('giữ nguyên');
  });

  it('AC-08-17: .aidev là liên kết ra ngoài repo (junction trên Windows) → không ghi gì ở đích', () => {
    const { dir, aidev } = repo();
    const outside = tempHome('aidev ngoài repo ');
    fs.symlinkSync(outside, aidev, 'junction');
    const before = fs.readdirSync(outside);
    expect(port.create(dir, YAML)).toBe('unsafe_dir');
    expect(fs.readdirSync(outside)).toEqual(before);
    expect(fs.lstatSync(aidev).isSymbolicLink()).toBe(true);
  });

  it('.aidev là một file → từ chối, file đó còn nguyên', () => {
    const { dir, aidev } = repo();
    fs.writeFileSync(aidev, 'x');
    expect(port.create(dir, YAML)).toBe('unsafe_dir');
    expect(fs.readFileSync(aidev, 'utf8')).toBe('x');
  });

  it('đường dẫn trỏ sang file khác ngay sau khi mở → từ chối, chưa ghi chữ nào, file lạ còn nguyên', () => {
    const { dir, file } = repo();
    const away = path.join(tempHome('aidev ngoài repo '), 'x.yaml');
    const open = fs.openSync;
    vi.spyOn(fs, 'openSync').mockImplementationOnce((...args) => {
      const fd = open(...args);
      fs.linkSync(file, away);
      fs.rmSync(file, { force: true });
      fs.writeFileSync(file, 'của người khác');
      return fd;
    });
    expect(port.create(dir, YAML)).toBe('unsafe_dir');
    expect(fs.readFileSync(file, 'utf8')).toBe('của người khác');
    expect(fs.readFileSync(away, 'utf8')).toBe('');
  });

  it('lỗi ghi giữa chừng → ném lỗi, không còn file hay thư mục nào do app tạo; thư mục có sẵn thì giữ', () => {
    const { dir, aidev } = repo();
    const full = () => vi.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => { throw Object.assign(new Error('hết chỗ'), { code: 'ENOSPC' }); });
    full();
    expect(() => port.create(dir, YAML)).toThrow('hết chỗ');
    expect(fs.existsSync(aidev)).toBe(false);
    fs.mkdirSync(aidev);
    full();
    expect(() => port.create(dir, YAML)).toThrow('hết chỗ');
    expect(fs.readdirSync(aidev)).toEqual([]);
    expect(port.create(dir, YAML)).toBe('created');
  });
});
