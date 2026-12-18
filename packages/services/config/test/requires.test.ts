import { describe, expect, it } from 'vitest';
import { satisfiesRange, validRange } from '../src/index.ts';

describe('service-config — requires semver (02 §3.9b, T-12-44)', () => {
  it.each([
    ['2.1.0', '>=2.1', true],
    ['2.0.9', '>=2.1', false],
    ['2.1.0', '>=99.0', false],
    ['2.1.0', '>= 2.1.0', true],
    ['2.5.0', '>=2.1 <3', true],
    ['3.0.0', '>=2.1 <3', false],
    ['2.9.9', '^2.0.0', true],
    ['3.0.0', '^2.0.0', false],
    ['0.2.9', '^0.2.3', true],
    ['0.3.0', '^0.2.3', false],
    ['0.0.4', '^0.0.3', false],
    ['1.2.9', '~1.2.3', true],
    ['1.3.0', '~1.2.3', false],
    ['1.9.0', '~1', true],
    ['2.1.7', '2.1.x', true],
    ['2.2.0', '2.1', false],
    ['5.0.0', '*', true],
    ['2.2.0', '>2.1', true],
    ['2.1.9', '>2.1', false],
    ['2.1.9', '<=2.1', true],
    ['2.2.0', '<=2.1', false],
    ['2.1.0', '2.1.0', true],
    ['2.1.1', '=2.1.0', false],
    ['1.5.0', '1.2 - 2', true],
    ['3.0.0', '1.2 - 2', false],
    ['2.3.0', '1.2.3 - 2.3.0', true],
    ['1.0.0', '<1 || >=2', false],
    ['2.0.0', '<1 || >=2', true],
    ['2.1.0-beta.1', '>=2.1', false],
    ['2.1.0-beta.2', '>=2.1.0-beta.10', false],
    ['2.1.0-rc.1', '>=2.1.0-beta.10', true],
  ])('%s thoả "%s" → %s', (version, range, ok) => {
    expect(satisfiesRange(version, range)).toBe(ok);
  });

  it('không biết phiên bản app (headless) hoặc dải không hiểu → không thoả (không âm thầm bỏ ràng buộc)', () => {
    expect(satisfiesRange(undefined, '>=2.1')).toBe(false);
    expect(satisfiesRange('unknown', '>=2.1')).toBe(false);
    for (const bad of ['>=abc', '- 2', '>*', '2.1.0 -', '>=2.1 || ~']) {
      expect(validRange(bad), bad).toBe(false);
      expect(satisfiesRange('2.1.0', bad), bad).toBe(false);
    }
    expect(validRange('>=2.1 <3 || ^4')).toBe(true);
  });

  it('bộ rỗng của "||" (đầu, giữa, cuối, chuỗi trống) và số có 0 đầu → không hiểu (npm coi bộ rỗng là *, ở đây không nới ngầm)', () => {
    for (const bad of ['||', '>=2 ||', '|| >=2', '>=2 || || <1', '', '   ', '>=02.1', '02.1.0', '2.01', '^02', '1.2 - 02']) {
      expect(validRange(bad), bad).toBe(false);
      expect(satisfiesRange('2.1.0', bad), bad).toBe(false);
    }
    expect(satisfiesRange('02.1.0', '>=2')).toBe(false);
    expect(satisfiesRange('2.0.0', '>=0.0.0 <2.10.0')).toBe(true);
    expect(satisfiesRange('10.0.0', '>=10')).toBe(true);
  });

  it('x-range có số sau x / * (x.1, *.1.2, >=x.1, 2.x.3) → không hiểu (npm từ chối; nhận thì khớp mọi bản)', () => {
    for (const bad of ['x.1', '*.1.2', '>=x.1', '2.x.3', '^x.1', '~*.2']) {
      expect(validRange(bad), bad).toBe(false);
      expect(satisfiesRange('2.1.0', bad), bad).toBe(false);
    }
    for (const ok of ['2.x', '2.x.x', '*', 'x', '2.*.*', '>=2.x']) expect(validRange(ok), ok).toBe(true);
  });

  it('cận trên không nhận pre-release của chính cận đó (<3, ^2, 2.x, >=2.1 <3 từ chối 3.0.0-beta; <2.1 từ chối 2.1.0-beta)', () => {
    for (const r of ['<3', '^2', '2.x', '>=2.1 <3', '~2.9']) expect(satisfiesRange('3.0.0-beta', r), r).toBe(false);
    expect(satisfiesRange('2.1.0-beta', '<2.1')).toBe(false);
    expect(satisfiesRange('2.1.0-beta', '<2.1.0-rc')).toBe(true);
    expect(satisfiesRange('2.0.0', '<3')).toBe(true);
    expect(satisfiesRange('2.9.9-beta', '<3')).toBe(true);
  });
});
