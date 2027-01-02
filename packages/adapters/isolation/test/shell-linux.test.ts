// T-06-71: AC-06-61 — dò lệnh shell trên Linux: `~`, `$HOME` và tên biến.
import { describe, expect, it } from 'vitest';
import { createShellInspector, type ShellDialect } from '../src/index.ts';

const vars = { HOME: '/home/dev' };
const linux = createShellInspector({ vars, platform: 'linux' });
const show = (cmd: string, shell: ShellDialect = 'bash', i = linux): string[] | string => {
  const r = i.paths(cmd, shell);
  return 'unparsable' in r ? `ERR ${r.reason}` : [...r.paths, ...r.writes, ...r.searches];
};

describe('AC-06-61: lệnh shell trên Linux', () => {
  it('`~` và `$HOME` ra thư mục home; đường dẫn giữ nguyên hoa thường và `..`', () => {
    expect(show('cat ~/.ssh/id_rsa')).toEqual(['~/.ssh/id_rsa']);
    for (const c of ['cat $HOME/.ssh/id_rsa', 'cat "${HOME}/.ssh/id_rsa"']) expect(show(c)).toEqual(['/home/dev/.ssh/id_rsa']);
    expect(show('cat link/../s.txt')).toEqual(['link/../s.txt']);
    expect(show('cd link && cat ../s.txt')).toEqual(['link', 'link/../s.txt']);
    expect(show('cat Src/A.ts')).toEqual(['Src/A.ts']);
  });

  it('tên biến phân biệt hoa thường', () => {
    for (const c of ['cat $home/root/.ssh/x', 'H=/home/dev/.ssh; h=/tmp; cat $H/x', 'H=/a; for h in b; do cat $H/x; done', 'H=/a; export "h"=/b; cat $H/x']) expect(show(c), c).toMatch(/^ERR .*hai biến khác nhau/);
    expect(show('src=./lib; cat $src/a')).toEqual(['./lib', './lib/a']);
    expect(show('home=./x; cat $home/a')).toEqual(['./x', './x/a']);
  });

  it('lệnh đặt lại HOME', () => {
    for (const c of ['HOME=/home/dev/.ssh; cat ~/x', 'export HOME=/srv && cd && cat x']) expect(show(c), c).toMatch(/^ERR đổi HOME/);
    expect(show('HOME=./tmp npm test')).toEqual(['./tmp']);
  });

  it('glob: chỉ nhận khi xác định được thư mục', () => {
    for (const c of ['cat */../s.txt', 'ls "li"*/..', 'D=..; cat l*/$D/s.txt']) expect(show(c), c).toMatch(/^ERR không xác định được đường dẫn/);
    expect(show('cat ../docs/*.md')).toEqual(['../docs']);
  });

  it('PowerShell dùng dấu ngăn của mình', () => {
    expect(show('Get-Content ..\\..\\x', 'powershell')).toEqual(['../../x']);
  });

  it('không khai hệ nào → giữ cách của Windows', () => {
    const win = createShellInspector({ vars });
    expect(show('cat $home/a', 'bash', win)).toEqual(['/home/dev/a']);
    expect(show('Get-Content ..\\..\\x', 'powershell', win)).toEqual(['..\\..\\x']);
  });
});
