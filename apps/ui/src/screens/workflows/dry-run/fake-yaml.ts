// Đọc các bước trong YAML cho engine giả (T-05-32); lỗi của bản đang gõ ở `fake-validate.ts`. Không phải bộ đọc YAML: chỉ hiểu cách viết của `yamlOf` và của các test, mỗi trường
// của bước một dòng, `with` và `on_fail` viết trong `{ }`.
import { decideLabels, type DecideWith, type PreviewStep } from '@aidev/contracts';

export interface ParsedStep {
  id: string;
  uses: string;
  auto: boolean;
  when: string | null;
  onFail: PreviewStep['onFail'];
  onChanges: string | null;
  decide: DecideWith | null;
}

const field = (block: string, re: RegExp) => re.exec(block)?.[1]?.trim() ?? null;

function decideOf(block: string): DecideWith {
  const options = [...(field(block, /options: \{([^}]*)\}/) ?? 'a: x, b: y').matchAll(/([\w-]+): ([^,]*)/g)].map((m) => [m[1] ?? '', m[2]?.trim() ?? ''] as const);
  const fallback = field(block, /on_uncertain: \{ default: ([\w-]+)/);
  return {
    state: 'x', question: { type: 'choice', instructions: 'x', options: Object.fromEntries(options), ...(/other: false/.test(block) ? { other: false } : {}) },
    on_uncertain: fallback === null ? ((field(block, /on_uncertain: (human|fail)/) ?? 'human') as 'human' | 'fail') : { default: fallback },
  };
}

function onFailOf(block: string): PreviewStep['onFail'] {
  const m = /on_fail: \{ goto: ([\w-]+), max_attempts: (\d+)/.exec(block);
  if (m) return { goto: m[1] ?? '', maxAttempts: Number(m[2]), feedback: 'findings' };
  return /on_fail: (continue|ignore)/.exec(block)?.[1] as 'continue' | 'ignore' | undefined ?? 'stop';
}

/** Các bước theo thứ tự chạy, kể cả `policy` chèn trước mỗi `git.pr` (02 §3.8 quy tắc 6). */
export function parseSteps(yaml: string): ParsedStep[] {
  const at = /^steps:[ \t]*\r?$/m.exec(yaml);
  if (!at) return [];
  // Tới dòng đầu tiên không thụt vào: hết `steps`.
  const body = yaml.slice(at.index + at[0].length).replaceAll('\r\n', '\n').split(/\n(?=\S)/)[0] ?? '';
  let prs = 0;
  return body.split(/\n(?= {2}- )/).filter((b) => b.startsWith('  - ')).flatMap((text) => {
    const uses = field(text, /uses: ([\w.-]+)/) ?? '';
    const step: ParsedStep = {
      id: field(text, /- (?:\{ )?id: ([\w-]+)/) ?? '', uses, auto: false, when: field(text, /\n {4}when: (.+)/), onFail: onFailOf(text), onChanges: field(text, /on_changes: ([\w-]+)/),
      decide: uses === 'decide' ? decideOf(text) : null,
    };
    const policy: ParsedStep = { id: prs > 0 ? `policy-${prs + 1}` : 'policy', uses: 'policy', auto: true, when: null, onFail: 'stop', onChanges: null, decide: null };
    if (uses !== 'git.pr') return [step];
    prs++;
    return [policy, step];
  });
}

export const labelsOf = (s: ParsedStep): string[] => (s.decide ? decideLabels(s.decide.question) : []);
