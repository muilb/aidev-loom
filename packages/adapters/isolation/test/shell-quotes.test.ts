// T-06-54: lexer biết đúng chuỗi, ngoặc, here-doc và chú thích hết ở đâu, nên lệnh phía sau luôn được xét; lời ghi commit nhiều dòng là chữ.
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';
import { lexShell } from '../src/shell/lex.ts';

type Shell = 'bash' | 'powershell';
const inspector = createShellInspector({ vars: { HOME: 'C:\\Users\\dev' } });
const denied = (cmd: string, shell: Shell): boolean => 'unparsable' in inspector.paths(cmd, shell);
const doc = (body: string, open = "'EOF'", close = 'EOF'): string => `$(cat <<${open}\n${body}\n${close}\n)`;

describe('T-06-54: lời ghi commit nhiều dòng', () => {
  it.each([
    `git commit -m "${doc('sửa lỗi a/b\n\n- không được "git push" ở đây\n- $x `y` $(z)\n\nCo-Authored-By: A <a@example.invalid>')}"`,
    `git add -A && git commit -m "${doc("don't đẩy (a; b")}"`,
    `git commit -am "${doc('x')}"`,
    `git commit --message="${doc('x')}"`,
    `git commit --message "${doc('x', '"EOF"')}"`,
    `git commit -m "tiêu đề\n\n${doc('x')}"`,
    `git commit -m "${doc('chữ thường', 'EOF')}"`,
    `if npm test; then git commit -m "${doc('x')}"; fi`,
    `git -C src commit -m "${doc('x')}"`,
    `git tag -a v1 -m "${doc('x')}"`,
    `git commit -m "${doc('x')}" && npm test`,
    "git commit -F - <<'EOF'\nkhông git push, don't\nEOF",
    "git commit -F - <<'EOF'\nx\nEOF\nnpm test",
  ])('chạy được: %s', (c) => expect(inspector.paths(c, 'bash')).toMatchObject({ inlineRead: false }));

  it('lời ghi giữ nguyên chữ', () => {
    expect(lexShell(`git commit -m "a ${doc('b "c"\n\nd')} e"`, 'bash').segments[0]?.words).toEqual(['git', 'commit', '-m', 'a b "c"\n\nd e']);
  });

  it.each([
    // Có lệnh chạy cùng.
    `git commit -m "${doc('x')}"; git push`, `git commit -m "${doc('x')}$(git push)"`, `git commit -m "${doc('$(git push)', 'EOF')}"`, `git commit -m "${doc('`git push`', 'EOF')}"`,
    "git commit -m \"$(cat <<'EOF'\nx\nEOF\ngit push\n)\"", "git commit -m \"$(cat <<'EOF' | sh\ngit push\nEOF\n)\"", "git commit -m \"$(cat <<'EOF'; git push\nx\nEOF\n)\"",
    "git commit -m \"$(cat <<'EOF'\nx\nEOF)\"; git push; \"\nEOF\n)\"", "git commit -m \"$(cat <<'EOF'\nx\n EOF\nEOF\n)\"", "git commit -m \"$(sh <<'EOF'\ngit push\nEOF\n)\"",
    "git commit -F - <<EOF\n$(git push)\nEOF", "git commit -F - <<'EOF'\nx\nEOF\ngit push", "git commit -F - <<'EOF'\n'\nEOF\ngit push\necho '",
    // Không phải `git commit` gõ thẳng: chữ có thể được chạy lại như lệnh.
    `eval git commit -m "${doc('$(git push)')}"`, `bash -c "${doc('git push')}"`, `sh -c x git commit -m "${doc('x')}" ; git push`, `git push -m "${doc('x')}"`,
    `setsid git commit -m "${doc('x')}"`, `git(){ bash; }; git commit -F - <<'EOF'\ngit push\nEOF`,
    "source /dev/stdin <<'EOF'\ngit push\nEOF", "source commit -F - <<'EOF'\ngit push\nEOF", "bash <<'EOF'\nls\nEOF", "cat <<'EOF' | bash\nls\nEOF",
  ])('vẫn không phân tích được: %s', (c) => expect(denied(c, 'bash')).toBe(true));

  it('PowerShell: here-string làm lời ghi', () => {
    for (const c of ["git commit -m @'\ndon't \"đẩy\" $x\n'@", "git commit -m @'\r\nx\r\n'@", 'git commit -m @"\nx "y"\n"@', "git commit -m @'\n'@", "$m = @'\nx (y\n'@; git commit -m $m"]) expect(inspector.paths(c, 'powershell'), c).toMatchObject({ writes: [] });
    expect(lexShell("git commit -m @'\ndon't\nb\n'@ -q", 'powershell').segments[0]?.words).toEqual(['git', 'commit', '-m', "don't\nb", '-q']);
    for (const c of ["git commit -m @'\n'\n'@; git push; echo ''", 'git commit -m @"\n$(git push)\n"@', "git commit -m a@'\n'\n'@; git push; echo '"]) expect(denied(c, 'powershell'), c).toBe(true);
  });
});

describe('T-06-54: chuỗi, ngoặc, chú thích, here-doc kết thúc đúng chỗ', () => {
  it.each([
    "echo $(echo ')'; git push)", 'echo "$(echo ")"; git push)"', "echo \"$(echo ')'; git push)\"", 'echo "$(echo "a"; git push)"', 'echo "`echo \\`git push\\``"', 'echo `echo \\"; git push; echo \\"`',
    'echo "$(case x in x) git push;; esac)"', "cat <<'EOF'\n'\nEOF\ngit push\necho '", "cat <<EOF\n# $(git push)\nEOF", "cat <<A <<B\n'\nA\n'\nB\ngit push", "cat <<-EOF\n\t'\n\tEOF\ngit push",
    '<<<[[ git push', 'x=(<<<\t&& \ngit push', 'echo ${x:-#}; git push', "echo ${x:-$(git push)}", "x=(('\ngit push", "(# '\n git push #'\n)", "((1 # 2)); git push", "echo $[1 # 2]; git push",
    "bash -c 'echo $(git push)'", "eval 'echo $(git push)'", "bash -c 'cat $X/a'", "echo $(cat <<'EOF'\n)\nEOF\ngit push)", "echo $'\\'' ; git push", 'echo \\" ; git push #"',
  ])('Bash: %s', (c) => expect(denied(c, 'bash')).toBe(true));

  it.each([
    'echo "$(echo "a"; git push)"', 'echo "`""; git push; echo "`""', "echo ’\"’; git push; echo ’\"’", 'echo “\'”; git push; echo “\'”', "echo a <# ' #>; git push <# ' #>", 'echo a <# b #>; git push',
    "echo (echo ')'; git push)", "echo @'\n'\n'@; git push; echo ''", "echo (ls)#'\ngit push #'", 'echo "a""b"; git push',
  ])('PowerShell: %s', (c) => expect(denied(c, 'powershell')).toBe(true));

  it('chữ trong nháy vẫn là chữ', () => {
    for (const c of ['echo "$(echo " ; git push ; echo ")"', 'echo "$(echo ")")"',  'echo "a \\$(git push)"', "echo '$(git push)'", 'echo $((1 << 2)); ls', 'echo "a" # it\'s', "cat <<'EOF' > a.txt\ndon't\nEOF", 'echo a#b', 'echo $#', 'x=$(ls | wc -l); echo $x', 'for ((i=0;i<3;i++)); do echo $i; done # it\'s']) expect(denied(c, 'bash'), c).toBe(false);
    for (const c of ['echo "a""; git push"', "echo 'it''s; git push'", 'echo "`$(git push)"', "echo a # it's", '<# it\'s #> ls', "echo a#b'c'"]) expect(denied(c, 'powershell'), c).toBe(false);
  });

  it('đường dẫn trong lệnh lồng: $ trong nháy đơn vẫn là biến', () => {
    expect(inspector.paths("bash -c 'cat $HOME/.ssh/id_rsa'", 'bash')).toMatchObject({ paths: ['C:\\Users\\dev/.ssh/id_rsa'] });
  });
});
