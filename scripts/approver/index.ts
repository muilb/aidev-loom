// scripts/approver — Approver chạy shadow (03 §11.4). Phase 0: chuẩn bị; cần PR trên GitHub để chạy thật.
// Dùng:
//   node scripts/approver/index.ts run --base <ref> [--head HEAD] --title "<tiêu đề PR>" --pr <số>
//        [--spec-dir docs/v2] [--dry-run] [--verdict-file f.json] [--no-log]
//   node scripts/approver/index.ts status        # tỉ lệ trùng + điều kiện uỷ quyền mức 0 / 1
// Ở mode shadow script KHÔNG bao giờ merge; chỉ in verdict (để đăng comment cố định) và ghi log.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { argValue, git } from '../lib/files.ts';
import { taskIdFromTitle } from '../lib/task-id.ts';
import { readDiff } from '../risk-level/git-diff.ts';
import { riskLevel } from '../risk-level/rules.ts';
import { formatResult } from '../risk-level/index.ts';
import { acExcerpt, fillTemplate, findTask, promptHash } from './input.ts';
import { formatRow, graduation, parseRows } from './log.ts';
import { spawnSpec } from './spawn.ts';
import { checkVerdict, extractJson, parseVerdict, type CheckedVerdict } from './verdict.ts';

interface ApproverConfig {
  mode: 'shadow' | 'delegated';
  approver: { provider: string; model: string; command: string[]; timeout_sec: number };
  graduation: { level0: { consecutive_agree: number }; level1: { consecutive_agree: number } };
  log: string;
}

export function loadConfig(root: string): ApproverConfig {
  return parseYaml(fs.readFileSync(path.join(root, '.approver/config.yaml'), 'utf8')) as ApproverConfig;
}

function buildPrompt(root: string, argv: string[]): { prompt: string; acs: string[]; level: 0 | 1 | 2; riskMd: string } {
  const base = argValue(argv, '--base') ?? 'origin/main';
  const head = argValue(argv, '--head') ?? 'HEAD';
  const title = argValue(argv, '--title') ?? '';
  const specDir = path.resolve(root, argValue(argv, '--spec-dir') ?? process.env.AIDEV_SPEC_DIR ?? 'docs/v2');
  const taskId = taskIdFromTitle(title);
  const task = taskId && fs.existsSync(specDir) ? findTask(specDir, taskId) : undefined;
  const risk = riskLevel({ files: readDiff(root, base, head), title });
  const riskMd = formatResult(risk, 'md');
  const prompt = fillTemplate(fs.readFileSync(path.join(root, '.approver/prompt.md'), 'utf8'), {
    task: task ? task.line : `(không tìm thấy task cho tiêu đề "${title}")`,
    acceptance_criteria: task ? acExcerpt(specDir, task.acs) : '',
    spec_excerpt: task ? acExcerpt(specDir, task.acs) : '',
    review_checklist: fs.readFileSync(path.join(root, '.approver/checklist.md'), 'utf8'),
    risk_level: riskMd,
    diff: git(root, ['diff', '--no-color', `${base}...${head}`]),
  });
  return { prompt, acs: task?.acs ?? [], level: risk.level, riskMd };
}

function invoke(cfg: ApproverConfig, prompt: string, verdictFile: string | undefined): CheckedVerdict['raw'] {
  if (verdictFile) return parseVerdict(extractJson(fs.readFileSync(verdictFile, 'utf8')));
  const spec = spawnSpec(cfg.approver.command);
  // spawnSync (không phải execFileSync): chỉ kiểu của spawnSync có windowsVerbatimArguments; lỗi / mã khác 0 vẫn ném như cũ.
  const res = spawnSync(spec.file, spec.args, {
    input: prompt,
    encoding: 'utf8',
    timeout: cfg.approver.timeout_sec * 1000,
    maxBuffer: 32 * 1024 * 1024,
    windowsVerbatimArguments: spec.windowsVerbatimArguments,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`Approver thoát mã ${String(res.status ?? res.signal)}: ${res.stderr.trim()}`);
  return parseVerdict(extractJson(res.stdout));
}

function runCmd(root: string, argv: string[]): void {
  const cfg = loadConfig(root);
  const { prompt, acs, level, riskMd } = buildPrompt(root, argv);
  const hash = promptHash(prompt);
  if (argv.includes('--dry-run')) {
    console.log(prompt);
    console.log(`\n<!-- prompt sha256: ${hash} -->`);
    return;
  }
  const checked = checkVerdict(invoke(cfg, prompt, argValue(argv, '--verdict-file')), acs);
  const row = formatRow({
    date: new Date().toISOString().slice(0, 10),
    pr: argValue(argv, '--pr') ?? '?',
    level,
    model: `${cfg.approver.provider}/${cfg.approver.model}`,
    promptHash: hash,
    verdict: checked.effective,
    evidence: checked.raw.acEvidence.length,
    concerns: checked.raw.concerns.length,
    owner: '',
  });
  if (!argv.includes('--no-log')) fs.appendFileSync(path.join(root, cfg.log), `${row}\n`);
  console.log(`## Approver (${cfg.mode}) — verdict: \`${checked.effective}\``);
  if (cfg.mode === 'shadow') console.log('_Chế độ shadow: chỉ ghi nhận, Owner vẫn duyệt thật (03 §11.4)._');
  console.log(riskMd);
  for (const p of checked.problems) console.log(`- ⚠ ${p}`);
  for (const c of checked.raw.concerns) console.log(`- ${c.severity}: ${c.message}${c.location ? ` (${c.location})` : ''}`);
  console.log(`\n<!-- aidev-approver model=${cfg.approver.provider}/${cfg.approver.model} prompt=${hash} -->`);
}

function statusCmd(root: string): void {
  const cfg = loadConfig(root);
  const rows = parseRows(fs.readFileSync(path.join(root, cfg.log), 'utf8'));
  const decided = rows.filter((r) => r.owner !== '');
  const agree = decided.filter((r) => (r.verdict === 'approve') === (r.owner === 'approve')).length;
  console.log(`Approver ${cfg.mode}: ${rows.length} PR, ${decided.length} đã có quyết định Owner, trùng ${agree}/${decided.length}`);
  const reqs = [cfg.graduation.level0.consecutive_agree, cfg.graduation.level1.consecutive_agree];
  for (const lvl of [0, 1] as const) {
    const g = graduation(rows, lvl, reqs[lvl] as number);
    console.log(
      `  mức ${lvl}: ${g.consecutiveAgree}/${g.required} liên tiếp, approve-cái-Owner-chặn: ${g.approvedOwnerBlocked} → ${g.eligible ? 'ĐỦ điều kiện (Owner quyết bằng ADR)' : 'chưa đủ'}`,
    );
  }
}

function main(argv: string[]): void {
  const root = process.cwd();
  const cmd = argv[0];
  if (cmd === 'run') runCmd(root, argv.slice(1));
  else if (cmd === 'status') statusCmd(root);
  else {
    console.error('Dùng: approver run --base <ref> --title "<PR>" --pr <n> [--dry-run] | approver status');
    process.exit(64);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
