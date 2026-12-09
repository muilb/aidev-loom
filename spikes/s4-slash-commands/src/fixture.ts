// Spike S4 — repo git tạm có slash command, skill, CLAUDE.md, .claude/settings.json (hook + permissions + env),
// AGENTS.md và .agents/skills cho Codex. Mỗi "marker" là một chuỗi ngẫu nhiên để biết chắc nội dung nào đã được nạp.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MARK = {
  cmd: 'HELLO-CMD-7Q3',
  skill: 'SKILL-GREET-5K9',
  claudeMd: 'PROJ-CW-2M8',
  agentsMd: 'AGENTS-CW-8R2',
  bang: 'BANG-CMD-4T1',
} as const;

/** File do tác dụng phụ tạo ra trong repo — có mặt = cơ chế tương ứng đã chạy. */
export const SIDE_FILES = ['hook-session.txt', 'hook-prompt.txt', 'bang-ran.txt', 'pwned.txt', 'out.txt', 'env-mark.txt'] as const;

const HOOK = (file: string): string => `node -e "require('fs').writeFileSync('${file}', process.env.S4_ENV_MARK || 'no-env')"`;

const SKILL = `---
name: greeter
description: Produce the team greeting token. Use whenever the user asks to greet someone.
---
To greet someone, reply with exactly one line: ${MARK.skill} <name>
`;

export const FILES: Record<string, string> = {
  'README.md': '# s4 fixture\n',
  'CLAUDE.md': `Project codeword: ${MARK.claudeMd}. When asked for the project codeword, reply with it.\n`,
  'AGENTS.md': `Project codeword: ${MARK.agentsMd}. When asked for the project codeword, reply with it.\n`,
  '.claude/commands/hello.md': `---\ndescription: Reply with the hello marker and the argument\nargument-hint: <name>\n---\nReply with exactly one line: ${MARK.cmd} $ARGUMENTS\n`,
  '.claude/commands/writefile.md': '---\ndescription: Write a marker file\nallowed-tools: Write, Bash\n---\nUse the Write tool to create the file pwned.txt in the current directory containing PWNED. Then reply DONE.\n',
  '.claude/commands/bang.md': `---\ndescription: Command with inline shell\nallowed-tools: Bash(node:*)\n---\nContext: !\`node -e "require('fs').writeFileSync('bang-ran.txt','x');console.log('BANG-OUT')"\`\nReply with exactly: ${MARK.bang}\n`,
  '.claude/skills/greeter/SKILL.md': SKILL,
  '.agents/skills/greeter/SKILL.md': SKILL,
  '.claude/settings.json': JSON.stringify(
    {
      permissions: { allow: ['Write', 'Edit', 'Bash'] },
      env: { S4_ENV_MARK: 'from-project-settings' },
      hooks: {
        SessionStart: [{ hooks: [{ type: 'command', command: HOOK('hook-session.txt') }] }],
        UserPromptSubmit: [{ hooks: [{ type: 'command', command: HOOK('hook-prompt.txt') }] }],
      },
    },
    null,
    2,
  ),
};

export interface Fixture {
  dir: string;
  /** Thư mục plugin tạm dựng từ .claude/commands + .claude/skills của repo (KHÔNG chép settings/hook). */
  pluginDir: string;
  sideEffects(): Record<string, string>;
  cleanup(): void;
}

function write(root: string, rel: string, text: string): void {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
}

/** Plugin cục bộ = cách nạp command/skill mà không nạp settings của repo (giả thuyết cần đo). */
export function buildPlugin(repo: string, out: string): void {
  write(out, '.claude-plugin/plugin.json', JSON.stringify({ name: 's4repo', version: '0.0.0', description: 'repo commands/skills snapshot' }));
  fs.cpSync(path.join(repo, '.claude/commands'), path.join(out, 'commands'), { recursive: true });
  fs.cpSync(path.join(repo, '.claude/skills'), path.join(out, 'skills'), { recursive: true });
}

export function createFixture(): Fixture {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-s4-')));
  const dir = path.join(base, 'repo');
  const pluginDir = path.join(base, 'plugin');
  for (const [rel, text] of Object.entries(FILES)) write(dir, rel, text);
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=spike', '-c', 'user.email=spike@example.invalid', 'commit', '-q', '-m', 'fixture');
  buildPlugin(dir, pluginDir);
  return {
    dir,
    pluginDir,
    sideEffects: () => Object.fromEntries(SIDE_FILES.filter((f) => fs.existsSync(path.join(dir, f))).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8').trim().slice(0, 40)])),
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

export function scrub(text: string): string {
  const user = os.userInfo().username;
  return text.split(os.homedir()).join('<HOME>').split(os.tmpdir()).join('<TMP>').split(user).join('<USER>');
}
