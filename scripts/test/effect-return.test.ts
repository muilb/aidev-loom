// T-12-75: luật lint chặn effect trả thẳng một biểu thức (React gọi giá trị đó như hàm dọn dẹp).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const eslint = new ESLint({ cwd: ROOT });

async function refused(effect: string): Promise<boolean> {
  const [r] = await eslint.lintText(`${effect};\n`, { filePath: path.join(ROOT, 'apps/ui/src/thu.tsx') });
  return r?.messages.some((m) => m.ruleId === 'no-restricted-syntax') ?? false;
}

it.each([
  ['useEffect(() => ref.current?.scrollIntoView?.({ block: "nearest" }), [])', true],
  ['useLayoutEffect(() => el.focus(), [])', true],
  ['React.useEffect(() => (a ? undefined : b()), [])', true],
  ['useEffect(async () => load(), [])', true],
  ['useEffect(() => void el.focus(), [])', false],
  ['useEffect(() => { el.focus(); }, [])', false],
  ['useEffect(() => engine.subscribe("workflows", retry), [])', false],
  ['useEffect(() => { return register(id); }, [])', false],
  ['useCallback(() => el.focus(), [])', false],
])('%s → bị chặn: %s', async (code, want) => {
  expect(await refused(code)).toBe(want);
});
