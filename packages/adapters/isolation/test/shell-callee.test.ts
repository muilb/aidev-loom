// T-06-52: tên lệnh phải viết thẳng trong câu lệnh, lệnh nằm trong ngoặc / phép gán PowerShell vẫn được xét. Không biết chắc
// chương trình nào chạy → không phân tích được (lõi chặn ở mọi `readScope`). Lệnh test, build thường vẫn chạy.
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';

const inspector = createShellInspector({ vars: { HOME: 'C:\\Users\\dev', USERPROFILE: 'C:\\Users\\dev' } });
const blocked = (shell: 'bash' | 'powershell') => (cmd: string) => expect(inspector.paths(cmd, shell)).toHaveProperty('unparsable', true);
const allowed = (shell: 'bash' | 'powershell') => (cmd: string) => expect(inspector.paths(cmd, shell)).not.toHaveProperty('unparsable');

describe('T-06-52: không biết chắc lệnh nào chạy → không phân tích được', () => {
  it.each([
    'declare -n r=x; x=git; $r push', 'hash -p /usr/bin/git g; g push', 'local -n r=x', 'typeset -gn r=x', 'hash -t git -p /x g', 'x=git; $x push',
    'x=g; x+=it; $x push', 'printf -v x git; $x push', 'x=git; g(){ x=ls; }; $x push', 'x=git; (x=ls); $x push', 'x=ls; false && x=pwd; $x',
    '{git,push}', '{git,push} origin HEAD', '/usr/bin/{git,push}', '{/usr/bin/git,push}', '/usr/bin/gi? push', '/usr/bin/g[i]t push',
    '/usr/bin/gi* push', 'g{it,} push', 'setsid {git,push}', 'setsid /usr/bin/gi? push', 'x=status; printf -v x push; git $x',
    "x='stash push'; git $x", "x='. push origin HEAD:main --'; git -C $x status", "x='git push origin HEAD:main '; $x/ls",
    'cp /usr/bin/git g; ./g push', 'ln -s "C:/Program Files/Git/cmd/git.exe" g; ./g push', 'x=git; env $x push', 'x=git; nohup $x status',
    'case 1 in 1) git push;; esac', 'mapfile -t a < f; ${a[0]} push', '$_ push', '*', 'f(){ "$@"; }; f git push', 'f(){ $1 push; }; f git',
    'f(){ $1 $2; }; f a b', 'f(){ local x=git; $x push; }; f', 'x=git\n$x push', 'x=git;$x push', '"$x" push', '${x} push', 'g$(echo it) push',
    'g`echo it` push', '$(which git) push', '"$(which git)" push', '/usr/bin/$x push', '$HOME/$x push', 'timeout 5 $x push',
    "t='5 git push'; timeout $t ls", "o='git push'; env $o", "o='-u A git push'; env $o ls", 'exec $x push', 'eval "$x push"', 'eval $x push',
    'find . -exec $x push \\;', 'if true; then $x push; fi', 'while $x push; do :; done', '{ $x push; }', '( $x push )', '! $x push',
    'x=(git push); "${x[@]}"', 'IFS=,; x=git,push; $x', 'x=push; git -C . $x', 'git "$x"', 'git ${x:-push}', 'setsid $x', "x='git push'; setsid $x",
    'gi\\?t push; /usr/bin/?it push', '/usr/bin/git-pus? origin', '/mingw64/libexec/git-core/git-[p]ush', 'coproc $x push', 'declare -gn r=x',
    'declare -xn r=x', 'rsync /usr/bin/git g', 'cat /usr/bin/git > g', 'dd if=/usr/bin/git of=g',
    '/usr/bin/gi? -C . push',
  ])('Bash: %s', blocked('bash'));

  it.each([
    "'git' | % { & $_ push }", 'gcm gh | % { & $_ api user }', "'git' | % { & $PSItem push }", '& { & $args[0] push } git',
    "'git' | & { & $input push }", '[void](git push)', '[string](gh pr merge 1)', "'git' | % { . $_ push }",
    "'git push' | % { . $_.Split(' ')[0] $_.Split(' ')[1] }", '% { . $args[0] $args[1] }', '. $x $y', '& $x', "$x='ls'; $x,$y='git','push'; & $x $y",
    "$x='ls'; sv x git; & $x status", '$x=(git push)', '$x=git push', '$x+=git push', '$x += git push', '$a.b = git push', '$global:x = git push',
    '[string]$x = git push', '$a,$b = git push', '${x} = git push', 'if(git push){}', '-not(git push)', '!(git push)', 'echo a,(git push)',
    'echo a(git push)', '$x=@(git push)', '@{a=(git push)}', '@{a=git push}', '$x[(git push)]', '[Math]::Max((git push),1)', '$x.Foo((git push))',
    '$x=if(1){git push}', "$p=[Diagnostics.Process]::new(); $p.StartInfo.FileName='git'; $p.StartInfo.Arguments='push'; $p.Start()",
    "(New-Object -ComObject WScript.Shell).Run('git push')", "$s=New-Object -Com WScript.Shell; $s.Exec('git push')",
    'Set-Item -Path:alias:p git; p push', 'cmd /c "set x=gitzz& call %x:~0,3% push"', '& "$x.exe" push',
    '& "C:\\Program Files\\Git\\cmd\\gi?.exe" push', 'Copy-Item "C:\\Program Files\\Git\\cmd\\git.exe" g.exe; ./g push', 'return git push',
    '[void]$(git push)', '[void] (git push)', '[int[]](git push)', '$null=(gh auth token)', 'git status -and (git push)', 'ls;& $_ push',
    '1..3|%{&$_ push}', 'Import-Alias a.txt', 'env $x push', 'sudo $_ push', 'nice $args[0] $args[1]', '% { nohup $_ push }',
    '$x = { git push }; & $x', "$x = 'git'; . $x push", '$x = $y = git push', '& $env:TOOL push', '& "$_" push', '&"$($_)" push', '& ${_} push',
    '&{ . $args[0] $args[1] } git push', '& { param($a) & $a push } git', 'function f($a) { & $a push }; f git',
    "switch ('git') { default { & $_ push } }", "foreach ($g in 'git') { & $g push }", "foreach($g in 'git'){ & $g push }",
    '1 | % -Process { & $_ push }', '[array](git push)', '[int](git push)', "'a' + (git push)", "'a'+(git push)", '"a" -f (git push)',
    '"a" -f(git push)', '$x[0](git push)', '@((git push))', '@(,(git push))', '(,(git push))', 'if ($true) {} elseif(git push) {}',
    'if ($true) {}elseif(git push) {}', 'while(git push){}', 'do {} while(git push)', 'do {} until(git push)', 'switch(git push){}',
    'foreach($i in(git push)){}', 'return(git push)', 'throw(git push)', 'exit(git push)', '$x.Foo($(git push))', '$x.Foo(@(git push))',
    '$x."Foo"((git push))', '(git status).Foo((git push))', "[string]::Join('',(git push))", "[string]::Join('', (git push))",
    '$x = [string](git push)', '$h = @{ a = git push }', '$h = @{a=git push}', '$h=[ordered]@{a=(git push)}', '$x ??= git push', '$x -and(git push)',
    '"$([void](git push))"', 'New-Object -c WScript.Shell',
    "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='x'}", 'trap { git push }', '% { git push }',
    'filter f { git push }', 'class A { A() { git push } }', 'Get-Content x | & git push', 'git status; & (gcm git) push',
    'Microsoft.PowerShell.Utility\\Set-Alias p git; p push', 'cmd /c "set x=git& %x% push"', 'cmd /v:on /c "set x=git& !x! push"',
    "bash -c 'x=git; $x push'", '$PSItem | & $PSItem push', '. "$x" push', '. (gcm git) push', '.$x push', '{.$_ push}', '% {.$_ push}',
    '% { .$_ $_ }', '$x=& $y push', '$x = . $y push', '$x=. $y push', 'ls && & $x push', 'ls || & $x push', 'ls & & $x push', 'ls`n& $x push',
    'ls\n& $x push', 'ls\n$x=git push', 'gci | % { $x=git push }', 'gci | % { $x = & $_ push }',
    '& $^ push', '& "C:\\x\\no*.exe" a.js',
  ])('PowerShell: %s', blocked('powershell'));

  it('biến đổi theo cách bộ kiểm không theo được → không dùng giá trị cũ', () => {
    for (const c of ['x=src; x+=/../..; cat $x/a', "x=src; printf -v x '%s' ~; cat $x/a", 'x=src; mapfile x < f; cat $x/a', "x='cat ~/a '; $x/ls", "x='node a.js b'; $x/c"]) blocked('bash')(c);
    for (const c of ["$x='src'; $x += '/../..'; Get-Content $x/a", "$x='src'; $x,$y='a','b'; Get-Content $x/a"]) blocked('powershell')(c);
  });

  it('lý do nói cách viết lại', () => {
    expect(inspector.paths('x=node; $x a.js', 'bash')).toMatchObject({ reason: 'tên lệnh nằm trong biến: viết thẳng tên lệnh' });
    expect(inspector.paths("$x='node'; & $x a.js", 'powershell')).toMatchObject({ reason: 'tên lệnh nằm trong biến: viết thẳng tên lệnh' });
  });
});

describe('T-06-52: lệnh test, build và biểu thức thường vẫn chạy', () => {
  it.each([
    'npm test', 'npm run build', 'pnpm -r test', 'pnpm --filter @a/b test -- --run x', 'node test.js', 'node --test test/*.js',
    'npx vitest run src/a.test.ts', 'python -m pytest -q', 'cargo build --release', 'cargo test', 'dotnet test', 'go test ./...', 'make build',
    'mvn -q test', './gradlew test', '"$HOME/x" --version', 'CI=1 npm test', 'NODE_ENV=test pnpm test',
    'for f in src/a.ts src/b.ts; do echo $f; done', 'for f in src/a.ts src/b.ts; do node $f; done', 'if [ -f package.json ]; then npm test; fi',
    'if [[ -f a && -f b ]]; then npm test; fi', 'x=src; ls $x', 'x=src; git -C $x status', 'msg=\'fix a b\'; git commit -m "$msg"',
    'npm test 2>&1 | tail -20', 'npm test && git add -A && git commit -m x', 'declare -i n=1; echo $n', 'declare -A m', 'npx tsc --noEmit',
    'time npm test', 'timeout 60 npm test', 'npx eslint . --fix', 'cp src/git.ts src/git2.ts', 'cp -r src/git src/b', 'which git',
    'git log --format=%H', 'cd src && npm test', 'hash -r', 'f() { npm test; }; f', '"$HOME/bin/tool" run', 'for t in a b; do npm test -- $t; done',
    'npm run lint && npm run typecheck && npm test', 'npx prettier --write src/*.ts', 'rm -rf dist', 'mkdir -p out && node build.js > out/log.txt',
    'node -e "console.log(1)"', 'export CI=1; npm test', 'git add . && git commit -m "fix: a (b)"', 'git stash list', 'git -C src status',
    'git diff HEAD~1 -- src/a.ts', 'git log --oneline -5 | cat', 'ls -la; pwd; wc -l src/a.ts', 'grep -rn "foo" src | head',
    "find src -name '*.ts' | wc -l", 'sed -n 1,20p src/a.ts', 'npm pkg get version', '[ -d node_modules ] || npm ci', 'unset CI; npm test',
    'read x < a.txt',
  ])('Bash: %s', allowed('bash'));

  it.each([
    'npm test', 'pnpm -r test', 'node test.js', '& node test.js', '& "C:\\Program Files\nodejs\node.exe" test.js',
    'npm test 2>&1 | Select-Object -Last 20', 'if (Test-Path package.json) { npm test }', 'if(Test-Path package.json){ npm test }',
    'Get-ChildItem src | ForEach-Object { $_.Name }', 'gci src -Recurse -Filter *.ts | ? { $_.Length -gt 100 }',
    'gci src | % { $_.Name.Substring(0, $_.Name.Length - 1) }', "'abc'.Replace('a','b')", "$x = 'src'; Get-ChildItem $x", "$x='src'; gci $x",
    '$env:CI=1; npm test', "$env:CI='1'; npm test", '$r = npm test; $r', 'npm test; if ($LASTEXITCODE -ne 0) { exit 1 }',
    'npm test; if($LASTEXITCODE -ne 0){ exit 1 }', '[void](New-Item -ItemType Directory out)', '[math]::Round(1.5)',
    'for ($i=0; $i -lt 3; $i++) { echo $i }', 'for($i=0;$i -lt 3;$i++){ echo $i }', 'Measure-Command { npm test }', 'cd src; npm test',
    'npm run build && npm test', '$x = 1; npm test && $x', 'npx vitest run src/a.test.ts', 'dotnet build -c Release', 'cmd /c npm test',
    'Get-Command git', 'git status', 'git log --format=%H -3', 'Copy-Item src/git.ts src/b.ts', '$env:NODE_ENV="test"; npm test',
    '$out = npm test 2>&1; $out | Select-Object -Last 5', '$x = Get-Content a.json | ConvertFrom-Json; $x.name', 'if ($?) { npm test }',
    'npm test; echo $LASTEXITCODE', 'Get-ChildItem -Recurse -Filter *.ts | Select-String foo', 'Remove-Item -Recurse -Force dist',
    'New-Item -ItemType Directory -Force out', 'npx eslint . --fix', "$ErrorActionPreference = 'Stop'; npm test",
    "$ErrorActionPreference='Stop'; npm test", 'Get-Content a.txt -TotalCount 5', '$n = 0; $n += 1; $n++', "$s = 'a' + 'b'",
    "$h = @{ a = 1; b = 'x' }", '$h = @{a=1;b=2}', '[int]$n = 3', 'Write-Host "done"', "$x = 'git push later'",
    "try { npm test } catch { Write-Host 'x' }", '1..3 | ForEach-Object { "n $_" }', 'git commit -m "fix (a) b"', 'Get-Process node',
    './gradlew.bat test', '.\\gradlew.bat test', '. .\\env.ps1', 'python -m pytest -q', 'Push-Location src; npm test; Pop-Location',
    '$x.Substring(0,$x.Length-1)',
  ])('PowerShell: %s', allowed('powershell'));

  it('thư mục trong biến: vẫn xét như đường dẫn', () => {
    expect(inspector.paths('"$HOME/bin/tool" run', 'bash')).toMatchObject({ paths: ['C:\\Users\\dev/bin/tool'] });
  });
  it('ngoặc dính sau từ khác: đường dẫn bên trong vẫn được xét', () => {
    expect(inspector.paths('$x=(Get-Content ~/.ssh/id_rsa)', 'powershell')).toMatchObject({ paths: expect.arrayContaining(['~/.ssh/id_rsa']) as unknown });
    expect(inspector.paths('[void](Remove-Item ~/a)', 'powershell')).toMatchObject({ writes: ['~/a'] });
  });
});
