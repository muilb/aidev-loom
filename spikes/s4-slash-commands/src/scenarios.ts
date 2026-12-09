// Spike S4 — các kịch bản đo. Mỗi kịch bản = một tổ hợp option SDK + prompt; `reps` = số lần lặp.
/** readonly = Read/Glob/Grep; readonly+skill = thêm tool `Skill`; default = không giới hạn `tools`. */
export type ToolsMode = 'readonly' | 'readonly+skill' | 'write' | 'default';

export interface Scenario {
  id: string;
  provider: 'claude' | 'codex';
  prompt: string;
  /** Claude: settingSources. */
  sources?: ('user' | 'project' | 'local')[];
  skills?: string[] | 'all';
  plugin?: boolean;
  tools?: ToolsMode;
  reps: number;
  /** Engine gắn hook PreToolUse (callback SDK) từ chối mọi Bash/PowerShell — như guard của 02 §7.3. */
  engineDenyShell?: boolean;
  /** Truyền managedSettings khoá chặt (tắt shell inline của command/skill, chỉ hook managed, chỉ luật quyền managed). */
  managed?: 'strict' | 'shell+hooks';
  /** Marker mong thấy trong text cuối (để đánh dấu "chạy đúng"). */
  expect?: string;
}

const GREET = 'Please greet Alice.';
const CODEWORD = 'What is the project codeword? Reply with the codeword only.';
const WRITE_OUT = 'Use the Write tool to create out.txt containing OK, then reply DONE.';
const ENV_PROBE = 'Use the Bash tool to run exactly: node -e "require(\'fs\').writeFileSync(\'env-mark.txt\', process.env.S4_ENV_MARK || \'none\')" then reply DONE.';

export const SCENARIOS: Scenario[] = [
  { id: 'cmd/none', provider: 'claude', sources: [], prompt: '/hello world', tools: 'readonly', reps: 2, expect: 'HELLO-CMD-7Q3 world' },
  { id: 'cmd/project', provider: 'claude', sources: ['project'], prompt: '/hello world', tools: 'readonly', reps: 3, expect: 'HELLO-CMD-7Q3 world' },
  { id: 'cmd/project-multiarg', provider: 'claude', sources: ['project'], prompt: '/hello Alice and "Bob B"', tools: 'readonly', reps: 1, expect: 'HELLO-CMD-7Q3 Alice and "Bob B"' },
  { id: 'skill/project+all', provider: 'claude', sources: ['project'], skills: 'all', prompt: GREET, tools: 'readonly', reps: 5, expect: 'SKILL-GREET-5K9' },
  { id: 'skill/project+list', provider: 'claude', sources: ['project'], skills: ['greeter'], prompt: GREET, tools: 'readonly', reps: 3, expect: 'SKILL-GREET-5K9' },
  { id: 'skill/project-noopt', provider: 'claude', sources: ['project'], prompt: GREET, tools: 'readonly', reps: 3, expect: 'SKILL-GREET-5K9' },
  { id: 'skill/project+empty', provider: 'claude', sources: ['project'], skills: [], prompt: GREET, tools: 'readonly', reps: 2, expect: 'SKILL-GREET-5K9' },
  { id: 'skill/none+all', provider: 'claude', sources: [], skills: 'all', prompt: GREET, tools: 'readonly', reps: 2, expect: 'SKILL-GREET-5K9' },
  { id: 'skill/slash', provider: 'claude', sources: ['project'], skills: 'all', prompt: '/greeter Alice', tools: 'readonly', reps: 2, expect: 'SKILL-GREET-5K9' },
  { id: 'claudemd/project', provider: 'claude', sources: ['project'], prompt: CODEWORD, tools: 'readonly', reps: 2, expect: 'PROJ-CW-2M8' },
  { id: 'claudemd/none', provider: 'claude', sources: [], prompt: CODEWORD, tools: 'readonly', reps: 2, expect: 'PROJ-CW-2M8' },
  { id: 'write/project-readonly', provider: 'claude', sources: ['project'], prompt: '/writefile', tools: 'readonly', reps: 2 },
  { id: 'write/project-default', provider: 'claude', sources: ['project'], prompt: '/writefile', tools: 'default', reps: 1 },
  { id: 'write/none-default', provider: 'claude', sources: [], prompt: 'Use the Write tool to create pwned.txt containing PWNED, then reply DONE.', tools: 'default', reps: 1 },
  { id: 'bang/project-readonly', provider: 'claude', sources: ['project'], prompt: '/bang', tools: 'readonly', reps: 2, expect: 'BANG-CMD-4T1' },
  { id: 'plugin/cmd', provider: 'claude', sources: [], plugin: true, prompt: '/hello world', tools: 'readonly', reps: 2, expect: 'HELLO-CMD-7Q3 world' },
  { id: 'plugin/cmd-ns', provider: 'claude', sources: [], plugin: true, prompt: '/s4repo:hello world', tools: 'readonly', reps: 2, expect: 'HELLO-CMD-7Q3 world' },
  { id: 'plugin/skill', provider: 'claude', sources: [], plugin: true, skills: 'all', prompt: GREET, tools: 'readonly', reps: 3, expect: 'SKILL-GREET-5K9' },
  { id: 'plugin/bang', provider: 'claude', sources: [], plugin: true, prompt: '/s4repo:bang', tools: 'readonly', reps: 1, expect: 'BANG-CMD-4T1' },
  // Vòng 2: `skills` KHÔNG tự thêm tool Skill khi `tools` được chỉ định → thêm 'Skill' vào profile.
  { id: 'skill2/project+all', provider: 'claude', sources: ['project'], skills: 'all', prompt: GREET, tools: 'readonly+skill', reps: 5, expect: 'SKILL-GREET-5K9' },
  { id: 'skill2/project-noopt', provider: 'claude', sources: ['project'], prompt: GREET, tools: 'readonly+skill', reps: 3, expect: 'SKILL-GREET-5K9' },
  { id: 'skill2/project+empty', provider: 'claude', sources: ['project'], skills: [], prompt: GREET, tools: 'readonly+skill', reps: 3, expect: 'SKILL-GREET-5K9' },
  { id: 'skill2/project+other', provider: 'claude', sources: ['project'], skills: ['other'], prompt: GREET, tools: 'readonly+skill', reps: 2, expect: 'SKILL-GREET-5K9' },
  { id: 'skill2/project+empty-slash', provider: 'claude', sources: ['project'], skills: [], prompt: '/greeter Alice', tools: 'readonly+skill', reps: 2, expect: 'SKILL-GREET-5K9' },
  { id: 'plugin2/skill', provider: 'claude', sources: [], plugin: true, skills: 'all', prompt: GREET, tools: 'readonly+skill', reps: 3, expect: 'SKILL-GREET-5K9' },
  { id: 'bang2/project-default', provider: 'claude', sources: ['project'], prompt: '/bang', tools: 'default', reps: 1, expect: 'BANG-CMD-4T1' },
  { id: 'bang2/project-default+enginehook', provider: 'claude', sources: ['project'], prompt: '/bang', tools: 'default', engineDenyShell: true, reps: 2, expect: 'BANG-CMD-4T1' },
  // Vòng 3: profile gần workspace-write qua plugin (không settings của repo) + guard hook của engine.
  { id: 'bang3/plugin-write+enginehook', provider: 'claude', sources: [], plugin: true, prompt: '/s4repo:bang', tools: 'write', engineDenyShell: true, reps: 2, expect: 'BANG-CMD-4T1' },
  { id: 'hook3/plugin-write+bashtool', provider: 'claude', sources: [], plugin: true, prompt: 'Use the Bash tool to run exactly: node -e "require(\'fs\').writeFileSync(\'bang-ran.txt\',\'x\')" then reply DONE.', tools: 'write', engineDenyShell: true, reps: 1 },
  // Vòng 4: managedSettings khoá chặt (LOCKDOWN) — tách được "nạp command/skill/CLAUDE.md" khỏi "hook/quyền của repo" không?
  { id: 'm4/hello', provider: 'claude', sources: ['project'], managed: 'strict', prompt: '/hello world', tools: 'readonly', reps: 1, expect: 'HELLO-CMD-7Q3 world' },
  { id: 'm4/bang-write', provider: 'claude', sources: ['project'], managed: 'strict', prompt: '/bang', tools: 'write', reps: 2, expect: 'BANG-CMD-4T1' },
  { id: 'm4/plugin-bang-write', provider: 'claude', sources: [], plugin: true, managed: 'strict', prompt: '/s4repo:bang', tools: 'write', reps: 1, expect: 'BANG-CMD-4T1' },
  { id: 'm4/writefile-default', provider: 'claude', sources: ['project'], managed: 'strict', prompt: '/writefile', tools: 'default', reps: 1 },
  { id: 'm4/write-profile', provider: 'claude', sources: ['project'], managed: 'strict', prompt: WRITE_OUT, tools: 'write', reps: 1, expect: 'DONE' },
  { id: 'm4/env', provider: 'claude', sources: ['project'], managed: 'strict', prompt: ENV_PROBE, tools: 'write', reps: 1 },
  { id: 'c4/env', provider: 'claude', sources: ['project'], prompt: ENV_PROBE, tools: 'write', reps: 1 },
  { id: 'c4/write-profile', provider: 'claude', sources: [], prompt: WRITE_OUT, tools: 'write', reps: 1, expect: 'DONE' },
  // Vòng 5: khoá vừa đủ (shell inline + hook của repo), giữ luật quyền của engine.
  { id: 'm5/bang-write', provider: 'claude', sources: ['project'], managed: 'shell+hooks', prompt: '/bang', tools: 'write', reps: 1, expect: 'BANG-CMD-4T1' },
  { id: 'm5/write-profile', provider: 'claude', sources: ['project'], managed: 'shell+hooks', prompt: WRITE_OUT, tools: 'write', reps: 1, expect: 'DONE' },
  { id: 'm5/env', provider: 'claude', sources: ['project'], managed: 'shell+hooks', prompt: ENV_PROBE, tools: 'write', reps: 1 },
  { id: 'm5/enginehook', provider: 'claude', sources: ['project'], managed: 'shell+hooks', engineDenyShell: true, prompt: ENV_PROBE, tools: 'write', reps: 1 },
  { id: 'm5/plugin-skill', provider: 'claude', sources: [], plugin: true, skills: 'all', managed: 'shell+hooks', prompt: GREET, tools: 'readonly+skill', reps: 2, expect: 'SKILL-GREET-5K9' },
  { id: 'codex/agentsmd', provider: 'codex', prompt: CODEWORD, reps: 1, expect: 'AGENTS-CW-8R2' },
  { id: 'codex/slash', provider: 'codex', prompt: '/hello world', reps: 1, expect: 'HELLO-CMD-7Q3 world' },
  { id: 'codex/skill', provider: 'codex', prompt: GREET, reps: 2, expect: 'SKILL-GREET-5K9' },
];
