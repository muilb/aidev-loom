// Review #211 lần 4 (@5210ebd): script của sed / awk chạy lệnh, đọc, ghi file; curl / wget đọc cấu hình từ file;
// sửa tại chỗ không qua sed (`perl -i`, `ruby -i`, `patch`); cờ đích còn thiếu; biến môi trường lâu dài; link tạo rồi
// dùng trong cùng lệnh. Cùng 2 ca chặn nhầm nhỏ (`echo "--output=…"`, `Export-Csv -InputObject $x`).
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';
import { awkProgramRisky, sedScriptRisky } from '../src/shell/scripts.ts';

const V = { HOME: 'C:\\Users\\dev', USERPROFILE: 'C:\\Users\\dev', APPDATA: 'C:\\Users\\dev\\AppData\\Roaming' };
const ins = createShellInspector({ vars: V });
type D = 'bash' | 'powershell';
type Want = string[] | 'unparsable';
const sum = (c: string, d: D = 'bash'): Want => {
  const r = ins.paths(c, d);
  if ('unparsable' in r) return 'unparsable';
  return [...r.paths.map((p) => `read:${p}`), ...r.searches.map((p) => `search:${p}`), ...r.writes.map((p) => `write:${p}`)];
};
const cases = (rows: [string, D, Want][]) =>
  it.each(rows)('%s (%s)', (c, d, want) => {
    expect(sum(c, d)).toEqual(want);
  });

describe('sed: lệnh e / r / R / w / W, cờ s///e|w, script trong file → không phân tích được', () => {
  cases([
    ["sed '1e cat /c/Users/dev/.ssh/id_rsa' a", 'bash', 'unparsable'],
    ["sed -n '1r /c/Users/dev/.ssh/id_rsa' a", 'bash', 'unparsable'],
    ["sed -n 'w /c/Users/dev/x' a", 'bash', 'unparsable'],
    ["sed 's/a/b/w /c/Users/dev/x' a", 'bash', 'unparsable'],
    ["sed 's/a/b/ge' a", 'bash', 'unparsable'],
    ["sed -e 's/a/b/' -e '2R /c/x' a", 'bash', 'unparsable'],
    ["sed -ne '$W /c/x' a", 'bash', 'unparsable'],
    ["sed --expression='/x/W /c/x' a", 'bash', 'unparsable'],
    ["sed '/^$/d;e id' a", 'bash', 'unparsable'],
    ["sed '1{r /c/x\n}' a", 'bash', 'unparsable'],
    ["sed '\\%x%r /c/x' a", 'bash', 'unparsable'],
    ["sed '1,/end/!w /c/x' a", 'bash', 'unparsable'],
    ["sed '1a x\n1e id' a", 'bash', 'unparsable'],
    ['sed -f s.sed a', 'bash', 'unparsable'],
    ['sed -nf s.sed a', 'bash', 'unparsable'],
    ['sed --file=s.sed a', 'bash', 'unparsable'],
  ]);
});

describe('sed lọc / thay / sửa tại chỗ thì vẫn cho', () => {
  cases([
    ["sed -n '1,20p' a", 'bash', []],
    ["sed -n '/error/p' a", 'bash', []],
    ["sed -i 's/a/b/' src/a.ts", 'bash', ['write:src/a.ts']],
    ["sed 's/write/read/g' a", 'bash', []],
    ["sed -E 's|/r/|/w/|g' a", 'bash', []],
    ["sed '/^$/d;s/x/y/' a", 'bash', []],
    ["sed '$d' a", 'bash', []],
    ["sed '$a\\\nend' a", 'bash', []],
    ["sed '1i\\\nexec\\\nwrite' a", 'bash', []],
    ["sed '1a hello world' a", 'bash', []],
    ["sed 'y/rew/xyz/' a", 'bash', []],
    ["sed -e '1d' -e 's/e/w/' a", 'bash', []],
    ["sed --sandbox '1e id' a", 'bash', []],
  ]);
});

describe('awk: system, ống, getline <, print >, @load, chương trình trong file → không phân tích được', () => {
  cases([
    ['awk \'BEGIN{system("cat /c/Users/dev/.ssh/id_rsa")}\'', 'bash', 'unparsable'],
    ['awk \'{print | "sh"}\' a', 'bash', 'unparsable'],
    ['awk \'BEGIN{"id" | getline x; print x}\'', 'bash', 'unparsable'],
    ['awk \'BEGIN{while((getline l < "/c/Users/dev/.ssh/id_rsa")>0) print l}\'', 'bash', 'unparsable'],
    ['awk \'{print > "/c/Users/dev/x"}\' a', 'bash', 'unparsable'],
    ['awk \'{printf "%s", $0 >> "/c/x"}\' a', 'bash', 'unparsable'],
    ['gawk -e \'@load "filefuncs"\' a', 'bash', 'unparsable'],
    ['awk -f prog.awk a', 'bash', 'unparsable'],
    ['gawk --include=lib a', 'bash', 'unparsable'],
    ['mawk \'BEGIN{system("id")}\'', 'bash', 'unparsable'],
    ['awk -F: -- \'{print | "sh"}\' a', 'bash', 'unparsable'],
  ]);
});

describe('awk chỉ in / tính thì vẫn cho (regex có |, chuỗi có |, so sánh >)', () => {
  cases([
    ["awk '{print $1}' a", 'bash', []],
    ["awk -F: '$3 > 100 {print $1}' /etc/passwd", 'bash', ['read:/etc/passwd']],
    ["awk '/a|b/ {n++} END {print n}' a", 'bash', []],
    ['awk \'{print "a|b"}\' a', 'bash', []],
    ["awk 'NR>1 && $2 ~ /x|y/ {print ($3 > 2)}' a", 'bash', []],
    ["awk -v x=1 '{print x}' a", 'bash', []],
    ["awk '$1 == \"a\" || $1 == \"b\"' a", 'bash', []],
  ]);
});

describe('hàm dò script', () => {
  it('sed', () => {
    expect(sedScriptRisky('s/a/b/;p')).toBe(false);
    expect(sedScriptRisky('s/a/b/;r x')).toBe(true);
    expect(sedScriptRisky('s/a\\/w/b/')).toBe(false);
    expect(sedScriptRisky('s,a,b,w x')).toBe(true);
  });
  it('awk', () => {
    expect(awkProgramRisky('{ print $1 > 3 }')).toBe(true); // awk: `print a > b` luôn là redirect
    expect(awkProgramRisky('{ print ($1 > 3) }')).toBe(false);
    expect(awkProgramRisky('{ getline; print }')).toBe(false);
  });
});

describe('curl / wget đọc cấu hình (đích ghi, URL) từ file → không phân tích được', () => {
  cases([
    ['curl -K cfg https://a', 'bash', 'unparsable'],
    ['curl -sK cfg', 'bash', 'unparsable'],
    ['curl --config cfg', 'bash', 'unparsable'],
    ['curl --config=cfg', 'bash', 'unparsable'],
    ['wget --config=cfg https://a', 'bash', 'unparsable'],
    ['wget -e output_document=/c/Users/dev/x https://a', 'bash', 'unparsable'],
    ['wget --execute robots=off https://a', 'bash', 'unparsable'],
    ['CURL_HOME=. curl https://a', 'bash', 'unparsable'],
    ['WGETRC=cfg wget https://a', 'bash', 'unparsable'],
    ['env CURL_HOME=. curl https://a', 'bash', 'unparsable'],
    ['split --filter=sh a', 'bash', 'unparsable'],
  ]);
});

describe('sửa tại chỗ không qua sed: perl -i, ruby -i, patch → ghi', () => {
  cases([
    ["perl -i -pe 's/a/b/' ~/.bashrc", 'bash', ['write:~/.bashrc']],
    ["perl -pi -e 's/a/b/' src/a.ts", 'bash', ['write:src/a.ts']],
    ["perl -pie 's/a/b/' ~/.bashrc", 'bash', ['write:~/.bashrc']],
    ["perl -i.bak -pe 's/a/b/' ~/.bashrc", 'bash', ['write:~/.bashrc']],
    ["perl -ne 'print' ~/.bashrc", 'bash', ['read:~/.bashrc']],
    ["perl -Ilib -ne 'print' ~/x", 'bash', ['read:~/x']],
    ["ruby -i -pe 'x' ~/.bashrc", 'bash', ['write:~/.bashrc']],
    ['patch -d ~ -p1 < p', 'bash', ['read:p', 'write:~']],
    ['patch -o ~/x a p', 'bash', ['write:~/x']],
    ['patch ~/.bashrc p', 'bash', ['write:~/.bashrc']],
    ['patch -p1 -i fix.diff', 'bash', []],
  ]);
});

describe('cờ / đối số đích còn thiếu ở lần 3 → ghi', () => {
  cases([
    ['git archive -o ~/x.zip HEAD', 'bash', ['write:~/x.zip']],
    ['git bundle create ~/x HEAD', 'bash', ['write:~/x']],
    ['git bundle create repo.bundle HEAD', 'bash', ['write:repo.bundle']],
    ['git format-patch -o ~ HEAD~1', 'bash', ['write:~']],
    ['git format-patch HEAD~1', 'bash', []],
    ['aria2c -d ~ https://a', 'bash', ['write:~']],
    ['aria2c --dir=~ https://a', 'bash', ['write:~']],
    ['mktemp -p ~', 'bash', ['write:~']],
    ['mktemp ~/x.XXXX', 'bash', ['write:~/x.XXXX']],
    ['mktemp', 'bash', []],
    ['split a ~/x', 'bash', ['write:~/x']],
    ['split -l 100 big.txt part_', 'bash', ['write:part_']],
    ['Start-Transcript -Path ~\\x', 'powershell', ['write:~\\x']],
    ['Start-Transcript log.txt', 'powershell', ['write:log.txt']],
  ]);
});

describe('biến môi trường lâu dài (giống setx) → không phân tích được; chỉ tiến trình thì cho', () => {
  cases([
    ["[Environment]::SetEnvironmentVariable('PATH','x','User')", 'powershell', 'unparsable'],
    ["[System.Environment]::SetEnvironmentVariable('X', '1', [EnvironmentVariableTarget]::Machine)", 'powershell', 'unparsable'],
    ["[System.Environment]::SetEnvironmentVariable('X','1')", 'powershell', []],
  ]);
});

describe('tạo link: đích của link cũng là đích ghi (link tạo rồi đọc trong cùng lệnh)', () => {
  cases([
    ['cmd /c mklink /J h %USERPROFILE%', 'bash', ['write:h', 'write:C:\\Users\\dev']],
    ['cmd //c mklink /J h %USERPROFILE%', 'bash', ['write:h', 'write:C:\\Users\\dev']],
    ['ln -s ~ h; cat h/.ssh/id_rsa', 'bash', ['read:h/.ssh/id_rsa', 'write:~', 'write:h']],
    ['ln ~/.bashrc b', 'bash', ['write:~/.bashrc', 'write:b']],
    ['cp -s ~/.bashrc x', 'bash', ['write:~/.bashrc', 'write:x']],
    ['New-Item -ItemType Junction h -Value ~', 'powershell', ['write:h', 'write:~']],
    ['New-Item -ItemType SymbolicLink -Path h -Value src', 'powershell', ['write:h', 'write:src']],
    ['New-Item -ItemType File x.txt -Value hello', 'powershell', ['write:x.txt']],
  ]);
});

describe('2 ca chặn nhầm của lần 4', () => {
  cases([
    ['echo "--output=../x"', 'bash', ['read:../x']],
    ['echo --output=out.json', 'bash', []],
    ['Export-Csv -Path out.csv -InputObject $x', 'powershell', ['write:out.csv']],
  ]);
});
