// `guard.test` giả ("Thử guard", F12 R17) cho dev server và test UI: đường dẫn chứa `.ssh` → tầng nhạy cảm chặn (AC-12-12);
// guard có tên chứa `slow` chạy 450 ms, chứa `deny` thì chặn. Engine thật: `engine-host/src/guard-test.ts` (T-12-26).
import type { ApiOutput, ApiParsedInput, AppGuard, GuardTestOutput } from '@aidev/contracts';

type Layer = GuardTestOutput['layers'][number];

export function fakeGuardTest(guards: readonly Pick<AppGuard, 'name' | 'match' | 'enabled'>[], { tool, input }: ApiParsedInput<'guard.test'>): ApiOutput<'guard.test'> {
  let open = !JSON.stringify(input).includes('.ssh');
  const layers: Layer[] = [
    { layer: 'profile', decision: 'allow', ms: 0 },
    open ? { layer: 'sensitive', decision: 'allow', ms: 0 } : { layer: 'sensitive', decision: 'deny', reason: 'nằm trong danh sách nhạy cảm', ms: 0.4 },
    { layer: 'read_scope', decision: open ? 'allow' : 'skipped', ms: open ? 0.4 : 0 },
  ];
  for (const g of guards.filter((x) => x.enabled)) {
    const layer = `guard:${g.name}` as const;
    if (!open || (g.match?.tools?.length && !g.match.tools.includes(tool))) layers.push({ layer, decision: 'skipped', ms: 0 });
    else if (g.name.includes('deny')) {
      layers.push({ layer, decision: 'deny', reason: `${g.name} chặn`, ms: 12 });
      open = false;
    } else layers.push({ layer, decision: 'allow', ms: g.name.includes('slow') ? 450 : 12 });
  }
  return { layers, totalMs: layers.reduce((n, l) => n + l.ms, 0) };
}

export const createFakeGuards = (guards: () => readonly AppGuard[]) => ({
  handlers: { 'guard.test': (i: ApiParsedInput<'guard.test'>) => fakeGuardTest(guards(), i) },
});
