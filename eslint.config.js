// @ts-check
// Cổng lint — 03 §5, ngân sách kích thước 01 §3.2.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const TEST_FILES = ['**/*.test.ts', '**/*.test.tsx', '**/test/**', '**/tests/**', '**/e2e/**'];

// ADR-049, 01 §3.1 (T-08-40): mỗi chỗ nối hỏi hệ điều hành một lần rồi truyền xuống. Phần khác nhau theo hệ nằm sau giao diện chung.
// `engine-host/src/platform.ts` chưa có: task đầu tiên chuyển một chỗ hỏi của engine-host thì tạo.
const ASK_PLATFORM_HERE = ['packages/adapters/process/src/platform.ts', 'packages/engine-host/src/platform.ts', 'apps/desktop/src/main/index.ts'];
const ASK_PLATFORM = 'Không hỏi hệ điều hành ở đây (ADR-049, 01 §3.1): nhận nó làm tham số từ chỗ nối, hoặc đặt phần khác nhau sau giao diện chung.';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/out/**', '**/release/**', '**/coverage/**', '.claude/**', 'spikes/**/fixtures/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.{ts,tsx,js,mjs,cjs}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // 01 §3.2: một file .ts/.tsx ≤ 400 dòng (không tính test), một hàm ≤ 80 dòng.
      'max-lines': ['error', { max: 400, skipBlankLines: false, skipComments: false }],
      'max-lines-per-function': ['error', { max: 80, skipBlankLines: false, skipComments: false, IIFEs: true }],
    },
  },
  {
    // 01 §3.2: một step type ≤ 300 dòng.
    files: ['packages/steps/src/**/*.ts'],
    rules: { 'max-lines': ['error', { max: 300 }] },
  },
  {
    // 01 §3.2: component React ≤ 250 dòng.
    files: ['apps/ui/src/**/*.tsx'],
    rules: { 'max-lines': ['error', { max: 250 }] },
  },
  {
    // T-12-75: React coi thứ effect trả về là hàm dọn dẹp. `() => el.scrollIntoView()` trả Promise ở Chromium mới, làm trắng cả cửa sổ (T-12-73),
    // mà kiểu của DOM vẫn ghi `void` nên TypeScript không báo.
    files: ['apps/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "CallExpression:matches([callee.name=/^use(Layout|Insertion)?Effect$/], [callee.property.name=/^use(Layout|Insertion)?Effect$/]) > ArrowFunctionExpression:first-child:not([body.type='BlockStatement'], [body.operator='void'], [body.callee.property.name='subscribe'])",
        message: 'Effect không trả thẳng một biểu thức. Không cần dọn dẹp thì viết `() => void …`; cần thì `() => { return …; }`; riêng `….subscribe(…)` thì trả thẳng được.',
      }],
    },
  },
  {
    // 01 §3.1, ADR-013 §3: chỉ decision-jev gọi HTTP tới Jev; kernel/guard/event-log/services/steps/contracts không gọi mạng trực tiếp.
    files: ['packages/contracts/src/**', 'packages/kernel/src/**', 'packages/guard/src/**', 'packages/event-log/src/**', 'packages/services/*/src/**', 'packages/steps/src/**', 'apps/ui/src/**'],
    rules: {
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Không gọi mạng ở đây (01 §3.1). Jev chỉ qua Decider → decision-jev.' }],
    },
  },
  {
    // Chỗ cũ nằm ở `eslint-suppressions.json`, đếm theo file, chỉ được bớt: bỏ một chỗ thì chạy `pnpm lint --prune-suppressions`.
    // Không tính test, script (kể cả `build/`) và `apps/station`.
    files: ['packages/**/src/**/*.{ts,tsx}', 'apps/*/src/**/*.{ts,tsx}'],
    ignores: [...TEST_FILES, 'apps/station/**', ...ASK_PLATFORM_HERE],
    rules: {
      'no-restricted-properties': ['error', ...['process', 'os'].map((object) => ({ object, property: 'platform', message: ASK_PLATFORM }))],
      'no-restricted-imports': ['error', { paths: ['os', 'node:os', 'process', 'node:process'].map((name) => ({ name, importNames: ['platform'], message: ASK_PLATFORM })) }],
    },
  },
  {
    files: TEST_FILES,
    rules: { 'max-lines': 'off', 'max-lines-per-function': 'off' },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { module: 'writable', require: 'readonly', __dirname: 'readonly' } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
