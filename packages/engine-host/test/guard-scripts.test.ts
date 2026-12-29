// T-06-24: engine-host nối `GuardScriptHost` của adapters/process vào runtime; tắt engine → kill guard còn chạy.
import { randomBytes } from 'node:crypto';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry, runtimeOf } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { type EngineRuntime, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
// Guard persistent tối giản: trả allow cho mọi dòng.
const SCRIPT = "require('readline').createInterface({input:process.stdin}).on('line',l=>process.stdout.write(JSON.stringify({id:JSON.parse(l).id,decision:'allow'})+'\\n'))";

describe('T-06-24 engine-host: guardScripts', () => {
  it('AC-06-16: runtime có guardScripts thật; Engine.close → guard bị kill, câu hỏi sau deny (INV-14)', async () => {
    const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers: createProviderRegistry(), onError: () => undefined });
    const rt = runtimeOf(engine.services) as EngineRuntime;
    const g = { name: 'g', run: [process.execPath, '-e', SCRIPT], mode: 'persistent' as const, timeout: 5 };
    await rt.guardScripts.open('s1', [g], { cwd: tempHome('guard wt ') });
    expect(await rt.guardScripts.ask('s1', 'g', { tool: 'Read' })).toEqual({ decision: 'allow' });
    engine.close();
    expect((await rt.guardScripts.ask('s1', 'g', { tool: 'Read' })).decision).toBe('deny');
  });
});
