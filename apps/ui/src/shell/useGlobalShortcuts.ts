// Phím tắt toàn cục (F16 R13) — bảng ở `@aidev/contracts` (shortcuts.ts), không khai báo phím ở đây.
// Phím theo vùng: phần tử tổ tiên của focus có `data-shortcut-scope="<scope>"` → `findShortcut` ưu tiên vùng đó;
// trúng phím theo vùng thì khung để component tự xử lý.
import { findShortcut, SHORTCUT_SCOPES, type ShortcutScope } from '@aidev/contracts';
import { useEffect, useRef, type RefObject } from 'react';
import type { ScreenId } from '../screens/ids.ts';
import { currentRegion, focusRegion, nextRegion } from './focus-regions.ts';
import type { ShellApi } from './context.tsx';

const SCREEN_SHORTCUTS: Readonly<Record<string, ScreenId>> = {
  'screen.sessions': 'sessions',
  'screen.workflows': 'workflows',
  'screen.projects': 'projects',
  'screen.memory': 'memory',
  'screen.audit': 'audit',
  'screen.board': 'board',
  'screen.settings': 'settings',
  'screen.needsYou': 'needsYou',
};

/** Vùng có phím riêng chứa phần tử đang focus, trong cùng trước. */
export function scopesOf(el: Element | null): ShortcutScope[] {
  const out: ShortcutScope[] = [];
  for (let cur = el?.closest('[data-shortcut-scope]'); cur; cur = cur.parentElement?.closest('[data-shortcut-scope]') ?? null) {
    const s = cur.getAttribute('data-shortcut-scope');
    if ((SHORTCUT_SCOPES as readonly string[]).includes(s ?? '')) out.push(s as ShortcutScope);
  }
  return out;
}

/** Focus ô tìm của sidebar màn đang mở (`[data-sidebar-search]`), mở sidebar nếu đang ẩn. */
function focusSidebarSearch(root: HTMLElement, shell: ShellApi): void {
  shell.toggleSidebar(false);
  // Sidebar có thể vừa hiện lại: đợi một frame để DOM cập nhật.
  setTimeout(() => {
    const target = [...root.querySelectorAll<HTMLElement>('[data-region="sidebar"] [data-sidebar-search]')].find((el) => !el.closest('[hidden]'));
    if (target) target.focus();
    else focusRegion(root, 'sidebar');
  }, 0);
}

/** Chạy hành động toàn cục; trả `false` nếu không phải việc của khung. */
export function runGlobalAction(id: string, root: HTMLElement, shell: ShellApi): boolean {
  const screen = SCREEN_SHORTCUTS[id];
  if (screen) {
    shell.navigate(screen);
    return true;
  }
  if (shell.runCommand(id)) return true;
  switch (id) {
    case 'session.new':
      // Mặc định khi hộp thoại Session mới (F02) chưa đăng ký lệnh: về màn Sessions.
      shell.navigate('sessions');
      return true;
    case 'needsYou.openOldest':
      // Khung đăng ký lệnh này ở `useOpenOldest`; chưa đăng ký thì mở màn Cần bạn.
      shell.navigate('needsYou');
      return true;
    case 'sidebar.toggle':
      shell.toggleSidebar();
      return true;
    case 'sidebar.find':
      focusSidebarSearch(root, shell);
      return true;
    case 'nav.back':
      shell.back();
      return true;
    case 'nav.forward':
      shell.forward();
      return true;
    case 'focus.nextRegion':
    case 'focus.prevRegion': {
      const dir = id === 'focus.nextRegion' ? 1 : -1;
      const to = nextRegion(root, currentRegion(document.activeElement), dir);
      if (to) focusRegion(root, to);
      return true;
    }
    default:
      return false;
  }
}

export function useGlobalShortcuts(rootRef: RefObject<HTMLElement | null>, shell: ShellApi): void {
  const shellRef = useRef(shell);
  shellRef.current = shell;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const root = rootRef.current;
      if (!root || e.defaultPrevented || e.isComposing) return;
      const hit = findShortcut(e, scopesOf(document.activeElement));
      if (!hit || hit.scope !== 'global') return;
      // Hộp thoại đang mở thì chỉ hộp đó nhận việc: không mở hộp khác, không đổi màn phía sau.
      if (document.querySelector('.dlg-overlay[data-state="open"]')) {
        e.preventDefault();
        return;
      }
      if (runGlobalAction(hit.id, root, shellRef.current)) e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rootRef]);
}
