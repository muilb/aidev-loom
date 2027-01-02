// Cổng kiến trúc — quy tắc phụ thuộc 01 §3.1 (03 §5).
// Đường dẫn là đường dẫn thật sau khi resolve symlink của pnpm (packages/..., apps/...).
const TEST = '(^|/)(test|tests|e2e)/|\\.test\\.tsx?$';
const TESTKITS = '^packages/providers/(provider|decision)-(testkit|fake)/';

// ADR-013 §2–3, ADR-014 §2: package dịch vụ (packages/services/<tên>) được import package dịch vụ nào. Package chưa có
// trong bảng không được import package dịch vụ nào.
const SERVICE_DEPS = {
  settings: [],
  // ADR-022: phần dọn worktree / branch tách thành package riêng, không import package dịch vụ nào.
  project: ['config', 'project-checks', 'project-cleanup', 'workspace-precheck'],
  // ADR-029: phần của tab Checks tách từ `project` và `config`; bản ghi project đi qua tham số.
  'project-checks': ['checks-detect', 'config'],
  // ADR-029: bộ dò của đề xuất `checks.yaml`, hàm thuần.
  'checks-detect': [],
  'project-cleanup': [],
  // ADR-041: phần chốt base và namespace tách từ `project`; bản ghi project đi qua tham số.
  'workspace-precheck': [],
  agents: ['settings'],
  'workflow-catalog': ['agents'],
  diagnostics: ['settings'],
  views: ['project'],
  // ADR-035: phần của màn session tách từ `views`; hai phần không gọi nhau.
  'session-views': [],
  // ADR-044: phần từng vòng tách từ `session-views`; hai phần không gọi nhau.
  'session-rounds': [],
  decisions: [],
  audit: ['views', 'diagnostics'],
  // ADR-042: phần giữ và dọn dữ liệu tách từ `audit`; dùng bộ chạy job của gói đó.
  'data-cleanup': ['audit', 'settings'],
  review: [],
  // ADR-028: workflow của người dùng, và Xem trước (T-05-34, cần cài đặt và tầng agent của project); danh mục không import ngược lại.
  'workflow-library': ['workflow-catalog', 'agents', 'settings'],
  // ADR-028: phần chạy thử tách từ `workflow-library`; gói đó không import ngược lại.
  'workflow-dry-run': ['workflow-library'],
  // ADR-037: nhập kit, tách từ `workflow-library`; gói đó không import ngược lại.
  'workflow-kit': ['workflow-library'],
  // ADR-045: hỏi Jev khi chưa có session; dùng cách dựng câu hỏi và cách đọc câu trả lời của `decisions`.
  'workflow-suggest': ['decisions'],
  // ADR-040: mục lục của repo; đọc git qua cổng do engine-host nối.
  'repo-outline': [],
  // ADR-027: phần finding tách từ `review`; hai phần không gọi nhau.
  findings: [],
  config: ['settings', 'config-trust'],
  // ADR-034: phần tin cậy lệnh (INV-21) tách từ `config`.
  'config-trust': [],
  // Q1-F15-1 (plan F15 §7), ADR-018 §2: service-memory chỉ import phần truy xuất (project / cấu hình đọc qua cổng của lõi).
  memory: ['memory-retrieval'],
  'memory-retrieval': [],
  // ADR-043 §7: ghi nhớ tạm và bài học; đọc kho bằng bộ đọc của `memory`, gói đó không import ngược lại.
  'memory-notes': ['memory', 'memory-lessons'],
  // ADR-047: từ bài học đã chọn thành file của kho, hàm thuần tách từ `memory-notes`; gói đó không import ngược lại.
  'memory-lessons': ['memory', 'memory-retrieval'],
  // Gợi ý ở màn chọn bài học, tách từ `memory-notes`; gói đó không import ngược lại. Gọi AI qua cổng do engine-host nối.
  'memory-assist': ['memory-notes'],
  // ADR-019 §2: cổng tạo session, tin cậy, provider đi qua port do engine-host nối.
  board: ['station-link', 'board-claims', 'board-notes', 'board-take', 'board-plan', 'board-drafts'],
  // ADR-024: phần máy tự lấy thẻ tách từ `board`; chỉ đọc trạng thái nối và cách phân loại lỗi.
  'board-take': ['station-link'],
  // ADR-026: phần giữ thẻ và báo trạm tách từ `board`; bảng việc và lần nhận đi qua cổng.
  'board-claims': ['station-link'],
  // ADR-043 §7: gửi ghi nhớ lên trạm; nội dung ghi nhớ và lần giữ thẻ đi qua cổng.
  'board-notes': ['station-link'],
  // ADR-031: bản nháp kế hoạch sprint và lần đưa đi; bảng và cửa gửi đi qua cổng.
  'board-plan': ['station-link'],
  // ADR-033: tạo nhiều thẻ từ danh sách nháp, dùng phần gửi theo loạt của `board-plan`; gói đó không import ngược lại.
  'board-drafts': ['board-plan', 'station-link'],
  // ADR-030: đọc GitHub và hỏi git đi qua cổng do engine-host nối.
  'pr-feedback': [],
  // ADR-030: phần giao sửa tách từ `pr-feedback`; hai phần không gọi nhau.
  'pr-fix': [],
  // ADR-036: bắt đầu session từ một PR đang mở; đọc GitHub, thẻ và bản nháp đính kèm đi qua cổng.
  'pr-review': [],
  // ADR-032: ảnh và file đính kèm; lõi hỏi qua cổng.
  attachments: [],
  // ADR-023: phần gọi trạm tách từ `board`.
  'station-link': [],
};
const KNOWN_SERVICES = Object.keys(SERVICE_DEPS).join('|');

/** `services-dag`: một luật cho mỗi package dịch vụ trong bảng + một luật cho package chưa có trong bảng. */
const serviceDagRules = Object.entries(SERVICE_DEPS)
  .map(([name, deps]) => ({
    name: 'services-dag',
    comment: `ADR-013 §3, ADR-014 §2: service-${name} ${deps.length ? `chỉ import ${deps.map((d) => `service-${d}`).join(', ')}` : 'không import package dịch vụ nào'}.`,
    severity: 'error',
    from: { path: `^packages/services/${name}/` },
    to: { path: '^packages/services/', pathNot: [name, ...deps].map((d) => `^packages/services/${d}/`) },
  }))
  .concat({
    name: 'services-dag',
    comment: 'ADR-013 §3: package dịch vụ chưa có trong bảng phụ thuộc không import package dịch vụ khác.',
    severity: 'error',
    from: { path: `^packages/services/(?!(?:${KNOWN_SERVICES})/)([^/]+)/` },
    to: { path: '^packages/services/', pathNot: '^packages/services/$1/' },
  });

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
      name: 'kernel-no-services',
      comment: 'ADR-013 §3: lõi không import package dịch vụ (gọi tới chúng chỉ qua port do engine-host nối), kể cả test.',
      severity: 'error',
      from: { path: '^packages/kernel/' },
      to: { path: '^packages/services/' },
    },
    {
      name: 'guard-event-log-only-contracts',
      comment: 'ADR-038 §B1: gói tách từ lõi nằm dưới lõi, chỉ import contracts, không import nhau, kể cả test.',
      severity: 'error',
      from: { path: '^packages/(guard|event-log)/' },
      to: { path: '^(packages|apps)/', pathNot: '^packages/($1|contracts)/' },
    },
    {
      name: 'guard-event-log-via-kernel',
      comment: 'ADR-038 §B1: chỉ lõi import thẳng gói tách từ nó; nơi khác lấy qua @aidev/kernel.',
      severity: 'error',
      from: { pathNot: '^packages/(kernel|guard|event-log)/' },
      to: { path: '^packages/(guard|event-log)/' },
    },
    {
      name: 'services-no-upper',
      comment: 'ADR-013 §3: package dịch vụ không import steps / engine-host / adapter / provider / app.',
      severity: 'error',
      from: { path: '^packages/services/' },
      to: { path: '^(packages/(steps|engine-host|adapters|providers)/|apps/)' },
    },
    {
      name: 'services-kernel-public-only',
      comment:
        'ADR-013 §3: package dịch vụ chỉ dùng API công khai @aidev/kernel (src/index.ts); test được dùng thêm ' +
        '@aidev/kernel/testing (test/helpers/). File không phải test bị chặn bởi kernel-testing-only-in-tests.',
      severity: 'error',
      from: { path: '^packages/services/' },
      to: { path: '^packages/kernel/', pathNot: ['^packages/kernel/src/index\\.ts$', '^packages/kernel/test/helpers/'] },
    },
    ...serviceDagRules,
    {
      name: 'memory-retrieval-only-contracts',
      comment: 'ADR-018 §2: phần truy xuất memory chỉ dựa vào contracts, kể cả test; nguồn, DB, git truyền vào qua tham số.',
      severity: 'error',
      from: { path: '^packages/services/memory-retrieval/' },
      to: { path: '^(packages|apps)/', pathNot: ['^packages/services/memory-retrieval/', '^packages/contracts/'] },
    },
    {
      name: 'kernel-testing-only-in-tests',
      comment: 'ADR-013 bước 5: chỉ file test được import @aidev/kernel/testing (packages/kernel/test/); ADR-038 §B2: @aidev/event-log/testing cũng vậy.',
      severity: 'error',
      from: { pathNot: TEST },
      to: { path: '^packages/(kernel|event-log)/test/' },
    },
    {
      name: 'station-link-testing-only-in-tests',
      comment: 'ADR-023: chỉ file test được import trạm giả ở @aidev/service-station-link/testing.',
      severity: 'error',
      from: { pathNot: TEST },
      to: { path: '^packages/services/station-link/test/' },
    },
    {
      name: 'steps-no-concrete',
      comment: '01 §3.1, ADR-013 §3: steps chỉ dựa vào kernel + contracts.',
      severity: 'error',
      from: { path: '^packages/steps/' },
      to: { path: '^(packages/(engine-host|providers|adapters|services)/|apps/)' },
    },
    {
      name: 'adapters-no-upper',
      comment: '01 §3.1, ADR-013 §3: adapter chỉ dựa vào kernel + contracts (và adapter khác).',
      severity: 'error',
      from: { path: '^packages/adapters/' },
      to: { path: '^(packages/(steps|engine-host|providers|services)/|apps/)' },
    },
    {
      name: 'providers-no-upper',
      comment: '01 §3.1, ADR-013 §3: provider chỉ dựa vào kernel + contracts.',
      severity: 'error',
      from: { path: '^packages/providers/' },
      to: { path: '^(packages/(steps|engine-host|adapters|services)/|apps/)' },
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
      name: 'station-only-contracts-and-store',
      comment: 'ADR-019 §2, ADR-025, 01 §3.1: trạm tin chỉ dùng contracts + adapters/store + station-board; không lõi, package dịch vụ, provider.',
      severity: 'error',
      from: { path: '^apps/station/', pathNot: TEST },
      to: { path: '^(packages|apps)/', pathNot: ['^apps/station/', '^packages/(contracts|adapters/store|station-board)/'] },
    },
    {
      name: 'station-tests-only-engine-host',
      comment: 'Plan F17 §3: test tích hợp của trạm được dùng thêm engine-host và provider giả.',
      severity: 'error',
      from: { path: '^apps/station/' },
      to: { path: '^(packages|apps)/', pathNot: ['^apps/station/', '^packages/(contracts|adapters/store|station-board|engine-host)/', TESTKITS] },
    },
    {
      name: 'nobody-imports-station',
      comment: 'ADR-019 §2: app chỉ gọi trạm qua mạng, không phần nào import code của trạm.',
      severity: 'error',
      from: { pathNot: '^apps/station/' },
      to: { path: '^apps/station/' },
    },
    {
      name: 'station-board-only-contracts-and-store',
      comment: 'ADR-025: bảng việc của trạm chỉ dùng contracts + adapters/store, kể cả test; không import ngược apps/station.',
      severity: 'error',
      from: { path: '^packages/station-board/' },
      to: { path: '^(packages|apps)/', pathNot: '^packages/(station-board|contracts|adapters/store)/' },
    },
    {
      name: 'only-station-imports-station-board',
      comment: 'ADR-019 §2, ADR-025: chỉ trạm tin dùng bảng việc của trạm; app gọi trạm qua mạng.',
      severity: 'error',
      from: { pathNot: '^(apps/station|packages/station-board)/' },
      to: { path: '^packages/station-board/' },
    },
    {
      name: 'station-board-testing-only-in-tests',
      comment: 'ADR-025: chỉ file test được import @aidev/station-board/testing, vì nó mở cả hàm ghi thẳng.',
      severity: 'error',
      from: { pathNot: TEST },
      to: { path: '^packages/station-board/test/' },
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
      comment: '01 §3.1, ADR-013 §3: không ai ngoài decision-jev gọi HTTP tới Jev; kernel/guard/event-log/services/steps/contracts/station-board không dùng http(s).',
      severity: 'error',
      from: { path: '^packages/(contracts|event-log|guard|kernel|services|station-board|steps)/', pathNot: '^packages/services/station-link/' },
      to: { dependencyTypes: ['core'], path: '^(node:)?(http|https|http2|net|tls)$' },
    },
    {
      name: 'station-link-only-https-client',
      comment: 'Plan F17 §3, §4, ADR-023: chỉ service-station-link gọi trạm bằng https / tls đã ghim chứng chỉ; không http trần, không mở cổng.',
      severity: 'error',
      from: { path: '^packages/services/station-link/' },
      to: { dependencyTypes: ['core'], path: '^(node:)?(http|http2|net)$' },
    },
    // INV-15 (T-14-09): code quyết định Jev không import phần lõi có quyền. Từng tham chiếu (cả trong file được import, vd.
    // raiseBudget ở budget) do scripts/decision-static.ts kiểm; ca vi phạm ở scripts/test/decision-static.test.ts.
    {
      name: 'decider-only-ledger',
      comment: 'INV-15, AC-14-10: kernel/decider chỉ dùng budget (đếm lượt), event-log, services, newId; không guard / human / runner / session.',
      severity: 'error',
      from: { path: '^packages/kernel/src/decider/' },
      to: { path: '^packages/(kernel|guard)/', pathNot: '^packages/kernel/src/(decider/|budget/index\\.ts$|services\\.ts$|session/ids\\.ts$)' },
    },
    {
      name: 'steps-decide-isolated',
      comment: 'INV-15, AC-14-10: bước decide và chỗ hỏi Jev của bước review không import bước khác (policy, approval, git…).',
      severity: 'error',
      from: { path: '^packages/steps/src/(decide/|review/ask-yes\\.ts$)' },
      to: { path: '^packages/steps/', pathNot: '^packages/steps/src/decide/' },
    },
    {
      name: 'decision-no-node-core',
      comment: 'INV-15, AC-14-10: code quyết định không tự ghi file, chạy lệnh hay mở DB; chỉ được dùng crypto (hash, seed).',
      severity: 'error',
      from: { path: '^packages/(kernel/src/decider|services/(decisions|workflow-suggest)/src|steps/src/decide)/|^packages/steps/src/review/ask-yes\\.ts$' },
      to: { dependencyTypes: ['core'], pathNot: '^(node:)?crypto$' },
    },
    {
      name: 'approval-step-only-index',
      comment: 'AC-14-25: module hỏi approval.scope_drift chỉ được index của steps import, bước khác không đọc kết quả qua nó.',
      severity: 'error',
      from: { pathNot: [TEST, '^packages/steps/src/(index\\.ts$|approval/)'] },
      to: { path: '^packages/steps/src/approval/' },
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
