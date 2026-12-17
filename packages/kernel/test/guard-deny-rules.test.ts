// T-06-28: rule deny của provider (02 §7.3 bước 2 lớp 1, ADR-002 lớp b) sinh từ cùng bảng nhạy cảm với hook.
import { describe, expect, it } from 'vitest';
import { createDenyRules, type GuardHost } from '../src/guard/index.ts';
import { buildDenyRules, toRulePath, type DenyRuleHost } from '../src/guard/deny-rules.ts';
import { pathKey } from '../src/guard/paths.ts';
import { buildSensitiveSet, sensitiveName, SENSITIVE_ENTRIES, SENSITIVE_NAME_GLOBS, type SensitiveRoots } from '../src/guard/sensitive.ts';

const roots: SensitiveRoots = {
  home: 'C:\\Users\\dev',
  appData: 'C:\\Users\\dev\\AppData\\Roaming',
  aidevHome: 'C:\\aidev',
  worktree: 'C:\\repo\\web-shop',
};
const same: DenyRuleHost = { realpath: (p) => p };
/** Rule có khớp đường dẫn rule-path `p` không (chỉ dạng `X` và `X/**` mà engine sinh). */
const covers = (rules: string[], p: string): boolean =>
  rules.some((r) => {
    const m = /^(Read|Edit)\((.*)\)$/.exec(r);
    const pat = (m?.[2] ?? '').toLowerCase();
    const q = p.toLowerCase();
    return pat === q || (pat.endsWith('/**') && (q + '/').startsWith(pat.slice(0, -2)));
  });

describe('kernel/guard — toRulePath (T-06-28)', () => {
  it('ổ đĩa → //c/…, POSIX → //…, UNC / tương đối → null, ký tự glob → ?', () => {
    expect(toRulePath('C:\\Users\\dev\\.ssh')).toBe('//c/Users/dev/.ssh');
    expect(toRulePath('D:/x/y/')).toBe('//d/x/y');
    expect(toRulePath('/home/u/.ssh')).toBe('//home/u/.ssh');
    expect(toRulePath('\\\\srv\\share\\x')).toBeNull();
    expect(toRulePath('rel\\x')).toBeNull();
    expect(toRulePath('C:\\a[b]\\c(d)*\\e')).toBe('//c/a?b?/c?d??/e');
  });
});

describe('kernel/guard — buildDenyRules (T-06-28)', () => {
  it('mỗi mục của bảng nhạy cảm có Read + Edit (cây thêm /**), cộng ~/… và tên ở mọi nơi', () => {
    const rules = buildDenyRules(roots, same);
    for (const tool of ['Read', 'Edit']) {
      expect(rules).toContain(`${tool}(//c/Users/dev/.ssh)`);
      expect(rules).toContain(`${tool}(//c/Users/dev/.ssh/**)`);
      expect(rules).toContain(`${tool}(~/.ssh/**)`);
      expect(rules).toContain(`${tool}(//c/Users/dev/AppData/Roaming/GitHub CLI/**)`);
      expect(rules).toContain(`${tool}(//c/Users/dev/.claude/.credentials.json)`);
      expect(rules).toContain(`${tool}(~/.npmrc)`);
      expect(rules).toContain(`${tool}(//c/aidev/**)`);
      for (const g of ['.env*', '*.pem', '*.key', '*.pfx', '*.p12']) expect(rules).toContain(`${tool}(**/${g})`);
    }
    expect(rules).not.toContain('Read(//c/Users/dev/.npmrc/**)');
    expect(new Set(rules).size).toBe(rules.length);
  });

  it('cùng nguồn với hook: mọi mục của buildSensitiveSet đều có rule; mọi tên nhạy cảm của hook khớp một glob rule', () => {
    const rules = buildDenyRules(roots, same);
    const set = buildSensitiveSet(roots, { cwd: roots.worktree, home: roots.home, realpath: (p) => p });
    expect(set.trees.length + set.files.length).toBe(SENSITIVE_ENTRIES.length);
    for (const e of [...set.trees, ...set.files]) {
      const rp = toRulePath(e.key);
      expect(rp && covers(rules, rp), e.label).toBe(true);
    }
    for (const n of ['.env', '.env.local', 'a.pem', 'b.KEY', 'c.pfx', 'd.p12']) {
      expect(sensitiveName(n), n).not.toBeNull();
      expect(SENSITIVE_NAME_GLOBS.some((g) => new RegExp(`^${g.glob.replace('.', '\\.').replace('*', '.*')}$`, 'i').test(n))).toBe(true);
    }
    // Rule chặt hơn hook ở một chỗ (không diễn đạt được ngoại lệ): `.env.example` bị rule chặn, hook cho.
    expect(sensitiveName('.env.example')).toBeNull();
    expect(rules).toContain('Read(**/.env*)');
  });

  it('home qua junction / 8.3: có cả dạng như cấu hình và dạng realpath', () => {
    const host: DenyRuleHost = { realpath: (p) => p.replace(/^C:\\Users\\DEV~1/i, 'D:\\Profiles\\dev') };
    const rules = buildDenyRules({ ...roots, home: 'C:\\Users\\DEV~1' }, host);
    expect(rules).toContain('Read(//c/Users/DEV~1/.ssh/**)');
    expect(rules).toContain('Read(//d/Profiles/dev/.ssh/**)');
  });

  it('worktree nằm trong <AIDEV_HOME>: chặn mục anh em trên đường đi, không bao giờ chặn chính worktree', () => {
    const dirs: Record<string, string[]> = {
      'c:\\aidev': ['WT', 'aidev.db', 'logs'],
      'c:\\aidev\\wt': ['s1', 's2'],
      'c:\\aidev\\wt\\s1': ['src'],
    };
    const host: DenyRuleHost = { realpath: (p) => p, listDir: (p) => dirs[pathKey(p)] ?? [] };
    const rules = buildDenyRules({ ...roots, worktree: 'C:\\aidev\\wt\\s1' }, host);
    for (const p of ['//c/aidev/aidev.db', '//c/aidev/logs', '//c/aidev/wt/s2']) {
      expect(rules).toContain(`Read(${p}/**)`);
      expect(rules).toContain(`Edit(${p})`);
    }
    expect(covers(rules, '//c/aidev/wt/s1')).toBe(false);
    expect(covers(rules, '//c/aidev/wt/s1/src/a.ts')).toBe(false);
    expect(covers(rules, '//c/aidev/aidev.db')).toBe(true);
    expect(rules.some((r) => /\(\/\/c\/aidev(\/wt)?(\/\*\*)?\)$/i.test(r))).toBe(false);
  });

  it('worktree trong <AIDEV_HOME> theo realpath (junction) cũng không bị chặn; thiếu listDir → không sinh rule <AIDEV_HOME>', () => {
    const host: DenyRuleHost = {
      realpath: (p) => p.replace(/^C:\\repo\\link/i, 'C:\\aidev\\wt\\s1'),
      listDir: (p) => (pathKey(p) === 'c:\\aidev' ? ['wt', 'logs'] : pathKey(p) === 'c:\\aidev\\wt' ? ['s1'] : []),
    };
    const rules = buildDenyRules({ ...roots, worktree: 'C:\\repo\\link' }, host);
    expect(covers(rules, '//c/aidev/wt/s1/src')).toBe(false);
    expect(covers(rules, '//c/aidev/logs')).toBe(true);
    const bare = buildDenyRules({ ...roots, worktree: 'C:\\aidev\\wt\\s1' }, { realpath: (p) => p });
    expect(bare.some((r) => r.includes('//c/aidev'))).toBe(false);
    expect(bare).toContain('Read(//c/Users/dev/.ssh/**)');
  });

  it('listDir lỗi ở một tầng → bỏ tầng đó, vẫn không chặn worktree', () => {
    const host: DenyRuleHost = {
      realpath: (p) => p,
      listDir: (p) => {
        if (pathKey(p) === 'c:\\aidev') throw new Error('EACCES');
        return ['s1', 's2'];
      },
    };
    const rules = buildDenyRules({ ...roots, worktree: 'C:\\aidev\\wt\\s1' }, host);
    expect(rules).toContain('Read(//c/aidev/wt/s2/**)');
    expect(covers(rules, '//c/aidev/wt/s1')).toBe(false);
  });

  it('createDenyRules dùng host của guard (home, appData)', () => {
    const host: GuardHost = { home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming', realpath: (p) => p };
    expect(createDenyRules({ worktree: 'C:\\repo\\web-shop', aidevHome: 'C:\\aidev', host })).toEqual(buildDenyRules(roots, host));
  });
});
