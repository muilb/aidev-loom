// Cổng kiến trúc — quy tắc phụ thuộc 01 §3.1 (03 §5).
// Đường dẫn là đường dẫn thật sau khi resolve symlink của pnpm (packages/..., apps/...).
const TEST = '(^|/)(test|tests|e2e)/|\\.test\\.tsx?$';
const TESTKITS = '^packages/providers/(provider|decision)-(testkit|fake)/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    { name: 'not-to-unresolvable', severity: 'error', from: {}, to: { couldNotResolve: true } },
    {
      name: 'not-to-undeclared-npm',
      comment: 'Package npm phải khai báo trong package.json của chính package đó.',
      severity: 'error',
      from: { pathNot: '^scripts/' },
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
    {
      name: 'contracts-only-zod',
      comment: '01 §3.1: contracts không phụ thuộc gì ngoài zod (dùng chung cho UI và engine).',
      severity: 'error',
      from: { path: '^packages/contracts/', pathNot: TEST },
      to: {
        pathNot: ['^packages/contracts/', 'node_modules/zod/', 'node_modules/.+/zod/'],
      },
    },
    {
      name: 'kernel-only-contracts',
      comment: '01 §3.1: kernel không import adapter / provider / steps / engine-host / app.',
      severity: 'error',
      from: { path: '^packages/kernel/' },
      to: { path: '^(packages/(steps|engine-host|providers|adapters)/|apps/)' },
    },
    {
      name: 'steps-no-concrete',
      comment: '01 §3.1: steps chỉ dựa vào kernel + contracts.',
      severity: 'error',
      from: { path: '^packages/steps/' },
      to: { path: '^(packages/(engine-host|providers|adapters)/|apps/)' },
    },
    {
      name: 'adapters-no-upper',
      comment: '01 §3.1: adapter chỉ dựa vào kernel + contracts (và adapter khác).',
      severity: 'error',
      from: { path: '^packages/adapters/' },
      to: { path: '^(packages/(steps|engine-host|providers)/|apps/)' },
    },
    {
      name: 'providers-no-upper',
      comment: '01 §3.1: provider chỉ dựa vào kernel + contracts.',
      severity: 'error',
      from: { path: '^packages/providers/' },
      to: { path: '^(packages/(steps|engine-host|adapters)/|apps/)' },
    },
    {
      name: 'providers-not-each-other',
      comment: '01 §3.1: provider không import lẫn nhau (test được dùng testkit / fake).',
      severity: 'error',
      from: { path: '^packages/providers/([^/]+)/', pathNot: TEST },
      to: { path: '^packages/providers/', pathNot: '^packages/providers/$1/' },
    },
    {
      name: 'providers-tests-only-testkits',
      comment: 'Test của provider chỉ được dùng testkit / fake của provider khác.',
      severity: 'error',
      from: { path: '^packages/providers/([^/]+)/(test|tests)/' },
      to: { path: '^packages/providers/', pathNot: ['^packages/providers/$1/', TESTKITS] },
    },
    {
      name: 'engine-host-no-apps',
      severity: 'error',
      from: { path: '^packages/engine-host/' },
      to: { path: '^apps/' },
    },
    {
      name: 'ui-only-contracts',
      comment: '01 §3.1: ui CHỈ import contracts (chặn bệnh "web chép logic core" của PoC).',
      severity: 'error',
      from: { path: '^apps/ui/' },
      to: { path: '^(packages/(?!contracts/)|apps/(?!ui/))' },
    },
    {
      name: 'ui-no-node-builtins',
      comment: 'Renderer sandboxed: không có Node.',
      severity: 'error',
      from: { path: '^apps/ui/', pathNot: TEST },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'desktop-only-contracts-and-launcher',
      comment: '01 §3.1: apps/desktop chỉ dùng contracts + engine-host launcher.',
      severity: 'error',
      from: { path: '^apps/desktop/' },
      to: { path: '^(packages/(?!(contracts|engine-host)/)|apps/(?!desktop/))' },
    },
    {
      name: 'cli-only-engine-host',
      comment: '01 §3.1: apps/cli dùng engine-host (+ contracts).',
      severity: 'error',
      from: { path: '^apps/cli/' },
      to: { path: '^(packages/(?!(contracts|engine-host)/)|apps/(?!cli/))' },
    },
    {
      name: 'only-provider-claude-imports-claude-sdk',
      comment: '01 §3: provider-claude là package DUY NHẤT import @anthropic-ai/claude-agent-sdk.',
      severity: 'error',
      from: { pathNot: '^(packages/providers/provider-claude/|spikes/)' },
      to: { path: '@anthropic-ai[/+]claude-agent-sdk' },
    },
    {
      name: 'only-provider-codex-imports-codex-sdk',
      comment: '01 §3: provider-codex là package DUY NHẤT import @openai/codex-sdk.',
      severity: 'error',
      from: { pathNot: '^(packages/providers/provider-codex/|spikes/)' },
      to: { path: '@openai[/+]codex-sdk' },
    },
    {
      name: 'only-store-imports-better-sqlite3',
      comment: 'ADR-005 §2: chỉ adapters/store import better-sqlite3 (đổi driver chỉ chạm adapter).',
      severity: 'error',
      from: { pathNot: '^(packages/adapters/store/|spikes/)' },
      to: { path: '(^|/)better-sqlite3(/|$)' },
    },
    {
      name: 'no-http-outside-decision-jev',
      comment: '01 §3.1: không ai ngoài decision-jev gọi HTTP tới Jev; kernel/steps/contracts không dùng http(s).',
      severity: 'error',
      from: { path: '^packages/(contracts|kernel|steps)/' },
      to: { dependencyTypes: ['core'], path: '^(node:)?(http|https|http2|net|tls)$' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(node_modules|dist|out|coverage)/|^\\.claude/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    combinedDependencies: false,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
