// @ts-check
// Cổng lint — 03 §5, ngân sách kích thước 01 §3.2.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const TEST_FILES = ['**/*.test.ts', '**/*.test.tsx', '**/test/**', '**/tests/**', '**/e2e/**'];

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
    // 01 §3.1, ADR-013 §3: chỉ decision-jev gọi HTTP tới Jev; kernel/services/steps/contracts không gọi mạng trực tiếp.
    files: ['packages/contracts/src/**', 'packages/kernel/src/**', 'packages/services/*/src/**', 'packages/steps/src/**', 'apps/ui/src/**'],
    rules: {
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Không gọi mạng ở đây (01 §3.1). Jev chỉ qua Decider → decision-jev.' }],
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
