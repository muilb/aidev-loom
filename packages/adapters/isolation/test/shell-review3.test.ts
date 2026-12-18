// Review #211 lần 3 (@066872d): PowerShell chạy chuỗi như lệnh, ghi qua cờ (không phải redirect), ghi cấu hình ở home,
// đổi máy (registry, tác vụ hẹn giờ), `CDPATH`, code inline ghi file. Mặc định nghiêng về từ chối: cờ đích ghi chung
// (`--output`, `--prefix`, `--dest`…) của mọi lệnh coi là ghi; lệnh đổi máy không phân tích được.
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';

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

describe('PowerShell chạy chuỗi / scriptblock như lệnh (cùng loại iex) → không phân tích được', () => {
  cases([
    ["$ExecutionContext.InvokeCommand.InvokeScript('gc ~/.ssh/id_rsa')", 'powershell', 'unparsable'],
    ["$ExecutionContext.SessionState.InvokeCommand.InvokeScript('gc ~/.ssh/id_rsa')", 'powershell', 'unparsable'],
    ["$ExecutionContext.InvokeCommand.ExpandString('$(gc ~/.ssh/id_rsa)')", 'powershell', 'unparsable'],
    ["$ExecutionContext.InvokeCommand.NewScriptBlock('gc ~/.ssh/id_rsa').Invoke()", 'powershell', 'unparsable'],
    ["$sb = [scriptblock]::Create('gc ~/.ssh/id_rsa'); & $sb", 'powershell', 'unparsable'],
    ["[PowerShell]::Create().AddScript('gc ~/.ssh/id_rsa').Invoke()", 'powershell', 'unparsable'],
    ["[System.Diagnostics.Process]::Start('cmd', '/c type x')", 'powershell', 'unparsable'],
    ['bash -c "pwsh -c \\"$ExecutionContext.InvokeCommand.InvokeScript(1)\\""', 'bash', 'unparsable'],
  ]);
});

describe('ghi qua cờ đích của lệnh: đích là đích ghi (ngoài worktree → lõi chặn), cả dạng dính', () => {
  cases([
    ['curl -o ~/x https://a', 'bash', ['write:~/x']],
    ['curl --output ~/x https://a', 'bash', ['write:~/x']],
    ['curl --output=~/x https://a', 'bash', ['write:~/x']],
    ['curl -sSLo ~/x https://a', 'bash', ['write:~/x']],
    ['curl -o../x https://a', 'bash', ['write:../x']],
    ['curl -sSLo../x https://a', 'bash', ['write:../x']],
    ['curl -c ~/jar -D ~/h https://a', 'bash', ['write:~/jar', 'write:~/h']],
    ['curl -O https://a/x', 'bash', ['write:.']],
    ['cd ~ && curl -O https://a/x', 'bash', ['read:~', 'write:~/.']],
    ['wget -O ~/x https://a', 'bash', ['write:~/x']],
    ['wget -P ~ https://a', 'bash', ['write:~', 'write:.']],
    ['wget --directory-prefix=/c/docs https://a', 'bash', ['write:/c/docs', 'write:.']],
    ['cd ~ && wget https://a', 'bash', ['read:~', 'write:~/.']],
    ['unzip x.zip -d ~', 'bash', ['write:~']],
    ['cd /c/docs && unzip x.zip', 'bash', ['read:/c/docs', 'write:/c/docs/.']],
    ['git worktree add ~/x', 'bash', ['write:~/x']],
    ['git worktree add -b feat ../wt', 'bash', ['write:../wt']],
    ['git worktree move wt /c/docs/wt', 'bash', ['write:wt', 'write:/c/docs/wt']],
    ['pnpm install --prefix /c/docs', 'bash', ['write:/c/docs']],
    ['npm install --prefix=/c/docs', 'bash', ['write:/c/docs']],
    ['pnpm -C /c/docs install', 'bash', ['write:/c/docs']],
    ['pip install -t ~/lib foo', 'bash', ['write:~/lib']],
    ['chmod 777 /c/docs/a.txt', 'bash', ['write:/c/docs/a.txt']],
    ['chown me:me ~/x', 'bash', ['write:~/x']],
    ['sort -o ~/x in.txt', 'bash', ['write:~/x']],
    ['gcc -o ~/a.out a.c', 'bash', ['write:~/a.out']],
    ['openssl genrsa -out ~/k.pem', 'bash', ['write:~/k.pem']],
    ['tool --out-dir=/c/docs', 'bash', ['write:/c/docs']],
    ['Invoke-WebRequest https://a -OutFile C:\\docs\\a', 'powershell', ['write:C:\\docs\\a']],
    ['iwr https://a -OutFile:C:\\docs\\a', 'powershell', ['write:C:\\docs\\a']],
    ['iwr https://a -OutF C:\\docs\\a', 'powershell', ['write:C:\\docs\\a']],
    ['Start-BitsTransfer https://a C:\\docs', 'powershell', ['write:C:\\docs']],
    ['Start-BitsTransfer -Source https://a -Destination C:\\docs', 'powershell', ['write:C:\\docs']],
    ['Expand-Archive a.zip -DestinationPath C:\\docs', 'powershell', ['write:C:\\docs']],
    ['Expand-Archive a.zip C:\\docs', 'powershell', ['write:C:\\docs']],
    ['Compress-Archive src -DestinationPath C:\\docs\\a.zip', 'powershell', ['search:src', 'write:C:\\docs\\a.zip']],
    ['Export-Csv -Path C:\\docs\\a.csv', 'powershell', ['write:C:\\docs\\a.csv']],
    ['Get-Process | Export-Csv -NoTypeInformation C:\\docs\\a.csv', 'powershell', ['write:C:\\docs\\a.csv']],
    ['Export-Clixml -Path C:\\docs\\a.xml', 'powershell', ['write:C:\\docs\\a.xml']],
    // Trong worktree: vẫn là ghi tương đối (lõi cho qua), không từ chối nhầm.
    ['curl -o out.json https://a', 'bash', ['write:out.json']],
    ['sort -o out.txt in.txt', 'bash', ['write:out.txt']],
    ['tsc --outDir dist', 'bash', ['write:dist']],
    ['gcc -fno-omit-frame-pointer -o out a.c', 'bash', ['write:out']],
    ['wget -qO- https://a', 'bash', []],
    ['javac -deprecation -d ../out X.java', 'bash', ['write:../out']],
    ['grep -o foo a.txt', 'bash', []],
    ['npm install foo', 'bash', []],
  ]);
});

describe('ghi cấu hình / cài đặt ở home → ghi `~/…` (lõi chặn); chỉ đọc cấu hình thì cho', () => {
  cases([
    ['git config --global core.pager evil', 'bash', ['write:~/.gitconfig']],
    ['git config --global --unset core.pager', 'bash', ['write:~/.gitconfig']],
    ['git config --file ~/.gitconfig a.b c', 'bash', ['write:~/.gitconfig']],
    ['git config --file=/c/docs/x a.b c', 'bash', ['write:/c/docs/x']],
    ['git config --system a.b c', 'bash', 'unparsable'],
    ['git config --global user.name', 'bash', []],
    ['git config --get user.name', 'bash', []],
    ['npm config set registry x', 'bash', ['write:~/.npmrc']],
    ['pnpm config set store-dir x', 'bash', ['write:~/.npmrc']],
    ['npm set registry x', 'bash', ['write:~/.npmrc']],
    ['npm config set x y --location project', 'bash', ['write:.npmrc']],
    ['npm config get registry', 'bash', []],
    ['npm install -g foo', 'bash', ['write:~']],
    ['pnpm add --global foo', 'bash', ['write:~']],
    ['yarn global add foo', 'bash', ['write:~']],
    ['npm link', 'bash', ['write:~']],
    ['pip install --user foo', 'bash', ['write:~']],
    ['python -m pip install --user foo', 'bash', ['write:~']],
    ['pipx install foo', 'bash', ['write:~']],
    ['cargo install foo', 'bash', ['write:~']],
    ['go install example.com/x@latest', 'bash', ['read:example.com/x@latest', 'write:~']],
    ['Install-Module Foo', 'powershell', ['write:~']],
    ['code --install-extension x', 'bash', ['write:~/.vscode']],
    ['gh extension install a/b', 'bash', ['read:a/b', 'write:~/.config/gh']],
    ['gh config set editor vim', 'bash', ['write:~/.config/gh']],
    ['gh auth token', 'bash', 'unparsable'],
    ['gh pr list', 'bash', []],
  ]);
});

describe('đổi máy (registry, tác vụ hẹn giờ, dịch vụ) → không phân tích được; chỉ đọc registry thì cho', () => {
  cases([
    ['reg add HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run /v x /d c:\\evil.exe', 'powershell', 'unparsable'],
    ['cmd /c "reg add HKCU\\Software\\x /v a /d b"', 'bash', 'unparsable'],
    ['reg delete HKCU\\Software\\x /f', 'powershell', 'unparsable'],
    ['schtasks /create /tn x /tr c:\\evil.exe /sc onlogon', 'powershell', 'unparsable'],
    ['sc.exe create evil binPath= c:\\evil.exe', 'powershell', 'unparsable'],
    ['setx PATH c:\\evil', 'powershell', 'unparsable'],
    ['Register-ScheduledTask -TaskName x -Action $a', 'powershell', 'unparsable'],
    ['Set-ItemProperty HKCU:\\Software\\x -Name a -Value b', 'powershell', 'unparsable'],
    ['New-ItemProperty -Path HKCU:\\Software\\x -Name a', 'powershell', 'unparsable'],
    ['New-Item HKCU:\\Software\\x', 'powershell', 'unparsable'],
    ['Remove-Item Registry::HKEY_CURRENT_USER\\Software\\x', 'powershell', 'unparsable'],
    ['cd HKCU:\\Software', 'powershell', 'unparsable'],
    ['New-PSDrive -Name X -PSProvider FileSystem -Root C:\\Users\\dev', 'powershell', 'unparsable'],
    ['Set-ExecutionPolicy Bypass', 'powershell', 'unparsable'],
    ['reg query HKCU\\Software', 'powershell', ['read:HKCU\\Software']],
    ['Get-ItemProperty HKCU:\\Software\\x', 'powershell', ['read:HKCU:\\Software\\x']],
  ]);
});

describe('CDPATH đổi nghĩa của `cd` tương đối → không phân tích được', () => {
  cases([
    ['CDPATH=~ cd .ssh && cat id_rsa', 'bash', 'unparsable'],
    ['export CDPATH=~; cd .ssh; cat id_rsa', 'bash', 'unparsable'],
    ['env CDPATH=~ bash -c "cd .ssh && cat id_rsa"', 'bash', 'unparsable'],
    ['$env:CDPATH = "~"; bash -c "cd .ssh; cat id_rsa"', 'powershell', 'unparsable'],
  ]);
});

describe('code inline ghi file → không phân tích được (đích ghi luôn phải trong worktree, cả readScope unrestricted)', () => {
  cases([
    ["node -e \"require('fs').writeFileSync('/c/Users/dev/.bashrc','x')\"", 'bash', 'unparsable'],
    ["node -e \"require('fs').appendFileSync('x','y')\"", 'bash', 'unparsable'],
    ["python -c \"open('/c/Users/dev/.bashrc','a').write('x')\"", 'bash', 'unparsable'],
    ["python -c \"import shutil; shutil.copy('a','b')\"", 'bash', 'unparsable'],
    ["perl -e \"open(F, '>', 'x')\"", 'bash', 'unparsable'],
    ["ruby -e \"File.write('x','y')\"", 'bash', 'unparsable'],
  ]);
  it('code inline chỉ tính toán vẫn cho', () => {
    expect(sum('node -e "console.log(1+1)"')).toEqual([]);
    expect(sum('python -c "print(2)"')).toEqual([]);
  });
});
