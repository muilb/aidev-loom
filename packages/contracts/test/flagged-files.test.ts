import { expect, it } from 'vitest';
import { isFlaggedFile } from '../src/index.ts';

it('F10 R8b, R20: file phải xem kỹ: khai báo gói, file cấu hình viết bằng code, script, .github/, .husky/', () => {
  for (const p of ['package.json', 'apps/a/package.json', 'composer.json', 'pnpm-lock.yaml', '.npmrc', 'x/Run.CMD', 'a.bat', 'a.ps1', 'a.sh', '.github/workflows/ci.yml', 'src/App.csproj', 'vite.config.ts', 'apps/a/eslint.config.mjs', 'a.config.js', 'a.config.cjs', '.eslintrc.cjs', 'apps/a/.prettierrc.js', 'gradlew', '.eslintrc', '.eslintrc.json', '.mocharc.json', '.cargo/config.toml', 'a/.cargo/config', 'noxfile.py', 'tox.ini', 'tests/conftest.py', '.husky/pre-commit', 'apps/a/.husky/pre-push']) expect(isFlaggedFile(p), p).toBe(true);
  for (const p of ['src/a.ts', 'docs/package.json.md', 'my-package.json', 'a.shx', 'x/.github/a', 'src/config.ts', 'a.config.json', 'husky/a', 'src/rc.js', 'my-gradlew', 'cargo/config.toml', '.eslintrc.md', 'conftest.py.md']) expect(isFlaggedFile(p), p).toBe(false);
});
