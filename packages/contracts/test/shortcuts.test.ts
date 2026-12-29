import { describe, expect, it } from 'vitest';
import {
  ALL_SHORTCUTS,
  GLOBAL_SHORTCUTS,
  SCOPED_SHORTCUTS,
  comboFromEvent,
  findShortcut,
  normalizeKeys,
  shortcutConflicts,
  type KeyEventLike,
  type ShortcutDef,
} from '../src/index.ts';

const ev = (key: string, mods: Partial<Omit<KeyEventLike, 'key'>> = {}): KeyEventLike => ({
  key,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe('bảng phím tắt (F16 R13, R14)', () => {
  it('AC-16-08: không có tổ hợp trùng giữa phím toàn cục và phím theo vùng của mọi feature', () => {
    expect(shortcutConflicts()).toEqual([]);
  });

  it('AC-16-08: bộ kiểm trùng bắt được cả trùng trong vùng và trùng phím toàn cục (kể cả viết khác thứ tự)', () => {
    const bad: ShortcutDef[] = [
      ...GLOBAL_SHORTCUTS,
      { id: 'x.a', keys: 'Enter', scope: 'composer', spec: 't' },
      { id: 'x.b', keys: 'enter', scope: 'composer', spec: 't' },
      { id: 'x.c', keys: 'Shift+Ctrl+n', scope: 'session-tree', spec: 't' },
    ];
    const c = shortcutConflicts(bad);
    expect(c).toHaveLength(2);
    expect(c.join('\n')).toMatch(/x\.a và x\.b/);
    expect(c.join('\n')).toMatch(/x\.c .*needsYou\.openOldest/);
  });

  it('AC-16-02: đủ phím toàn cục của R13 (Ctrl+1…6, Ctrl+,, Ctrl+Shift+U, F6)', () => {
    const map = Object.fromEntries(GLOBAL_SHORTCUTS.map((s) => [s.keys, s.id]));
    expect(map).toMatchObject({
      'Ctrl+N': 'session.new',
      'Ctrl+Shift+N': 'needsYou.openOldest',
      'Ctrl+1': 'screen.sessions',
      'Ctrl+2': 'screen.workflows',
      'Ctrl+3': 'screen.projects',
      'Ctrl+4': 'screen.memory',
      'Ctrl+5': 'screen.audit',
      'Ctrl+6': 'screen.board',
      'Ctrl+,': 'screen.settings',
      'Ctrl+Shift+U': 'screen.needsYou',
      'Ctrl+B': 'sidebar.toggle',
      'Ctrl+F': 'sidebar.find',
      'Alt+ArrowLeft': 'nav.back',
      'Alt+ArrowRight': 'nav.forward',
      F6: 'focus.nextRegion',
      'Shift+F6': 'focus.prevRegion',
    });
    expect(GLOBAL_SHORTCUTS).toHaveLength(16);
  });

  it('mọi khai báo ở dạng chuẩn, id không trùng, có phím theo vùng của F01, F02, F03/F04', () => {
    for (const s of ALL_SHORTCUTS) expect(normalizeKeys(s.keys), s.id).toBe(s.keys);
    expect(new Set(ALL_SHORTCUTS.map((s) => s.id)).size).toBe(ALL_SHORTCUTS.length);
    expect(new Set(SCOPED_SHORTCUTS.map((s) => s.scope))).toEqual(new Set(['session-tree', 'new-session-dialog', 'composer']));
  });

  it('normalizeKeys', () => {
    expect(normalizeKeys('shift+ctrl+n')).toBe('Ctrl+Shift+N');
    expect(normalizeKeys('Control+Alt+left')).toBe('Ctrl+Alt+ArrowLeft');
    expect(normalizeKeys('cmd+k')).toBe('Meta+K');
    expect(() => normalizeKeys('Ctrl+')).toThrow(/thiếu phím chính/);
    expect(() => normalizeKeys('Ctrl+Shift')).toThrow(/thiếu phím chính/);
    expect(() => normalizeKeys('Ctrl+Ctrl+N')).toThrow(/lặp/);
    expect(() => normalizeKeys('Hyper+N')).toThrow(/lạ/);
  });

  it('comboFromEvent: chữ in hoa, ký hiệu bỏ Shift (bố cục US / JIS)', () => {
    expect(comboFromEvent(ev('n', { ctrlKey: true }))).toBe('Ctrl+N');
    expect(comboFromEvent(ev('N', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+N');
    expect(comboFromEvent(ev('@', { shiftKey: true }))).toBe('@');
    expect(comboFromEvent(ev('@'))).toBe('@');
    expect(comboFromEvent(ev(',', { ctrlKey: true }))).toBe('Ctrl+,');
    expect(comboFromEvent(ev('Enter', { shiftKey: true }))).toBe('Shift+Enter');
    expect(comboFromEvent(ev(' '))).toBe('Space');
  });

  it('findShortcut: vùng đang focus trước, rồi toàn cục', () => {
    expect(findShortcut(ev('Enter'), ['composer'])?.id).toBe('composer.send');
    expect(findShortcut(ev('Enter'), ['session-tree'])?.id).toBe('tree.open');
    expect(findShortcut(ev('Enter'), [])).toBeUndefined();
    expect(findShortcut(ev('n', { ctrlKey: true }), ['composer'])?.id).toBe('session.new');
    expect(findShortcut(ev('F6', { shiftKey: true }), ['session-tree'])?.id).toBe('focus.prevRegion');
    expect(findShortcut(ev('@', { shiftKey: true }), ['composer'])?.id).toBe('composer.mention');
    expect(findShortcut(ev('Enter', { ctrlKey: true }), ['new-session-dialog', 'global'])?.id).toBe('newSession.start');
  });
});
