/// <reference lib="dom" />
// Phép đo chữ bị cắt / tràn của AC-16-10, dùng ở phase1-exit.e2e.ts. File này không khớp `*.e2e.ts` nên Playwright không chạy nó như test.
import type { Page } from '@playwright/test';

/**
 * Đo bằng DOM, không phụ thuộc font của máy: phần tử có chữ mà nội dung rộng / cao hơn khung khi `overflow` không cho cuộn (hidden / clip,
 * kể cả `text-overflow: ellipsis`), hoặc nằm lấn ra ngoài cửa sổ. Chữ dưới mép cửa sổ mà người dùng cuộn dọc tới được thì không tính là
 * tràn; tràn ngang thì luôn tính. Bỏ qua ô nhập (giá trị người dùng gõ), phần tử không hiện và chữ chỉ dành cho trình đọc màn hình.
 */
export async function clippedText(win: Page): Promise<string[]> {
  return win.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    /** Có vùng cuộn dọc nằm trọn trong cửa sổ đưa được đáy phần tử lên, và không khung nào ở giữa cắt mất nó. */
    const scrollsTo = (el: HTMLElement): boolean => {
      const { bottom } = el.getBoundingClientRect();
      for (let at = el; getComputedStyle(at).position !== 'fixed' && at.parentElement; at = at.parentElement) {
        const box = at.parentElement;
        const r = box.getBoundingClientRect();
        const { overflowY } = getComputedStyle(box);
        if (['auto', 'scroll'].includes(overflowY)) return r.bottom <= vh + 1 && bottom - r.top + box.scrollTop <= box.scrollHeight + 1;
        if (['hidden', 'clip'].includes(overflowY) && bottom > r.bottom + 1) return false;
      }
      return false;
    };
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      if (el.closest('input, textarea, select, [contenteditable="true"], [aria-hidden="true"]')) continue;
      const text = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      if (!text) continue;
      const r = el.getBoundingClientRect();
      // ≤ 1 px: chữ chỉ cho trình đọc màn hình (`.visually-hidden`, NFR-09), cố ý không hiện.
      if (r.width <= 1 || r.height <= 1) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden') continue;
      const label = `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').join('.') : ''} "${text.slice(0, 60)}"`;
      const hidesX = ['hidden', 'clip'].includes(cs.overflowX);
      const hidesY = ['hidden', 'clip'].includes(cs.overflowY);
      if (hidesX && el.scrollWidth > el.clientWidth + 1) out.push(`cắt ngang: ${label}`);
      else if (hidesY && el.scrollHeight > el.clientHeight + 1) out.push(`cắt dọc: ${label}`);
      else if (r.right > vw + 1 || (r.bottom > vh + 1 && !scrollsTo(el))) out.push(`tràn cửa sổ: ${label}`);
    }
    return out;
  });
}

/** Dựng vài khung mẫu đè lên cửa sổ rồi đo, để phép đo không bỏ lọt chữ người dùng không tới được. Trả tên các khung bị báo. */
export async function clippedSamples(win: Page): Promise<string[]> {
  await win.evaluate(() => {
    const box = (css: string, ...children: HTMLElement[]) => {
      const el = document.createElement('div');
      el.style.cssText = css;
      el.append(...children);
      return el;
    };
    const text = (name: string, css = '') => Object.assign(box(`width: 200px; height: 20px; ${css}`), { textContent: `mẫu ${name}` });
    const tall = () => box('height: 3000px');
    const full = 'position: fixed; inset: 0;';
    const host = box('');
    host.id = 'e2e-clip';
    host.append(
      box(`${full} overflow-y: auto`, tall(), text('cuộn tới được')),
      box(`${full} overflow: hidden`, tall(), text('vùng không cuộn')),
      box(`${full} overflow-y: auto`, box('height: 100px; overflow: hidden', tall(), text('khung ở giữa cắt mất'))),
      box(`${full} overflow-y: auto`, tall(), text('đứng yên khi cuộn', 'position: fixed; top: 100vh')),
      box('position: fixed; left: 0; top: 0; width: 300px; height: 150vh; overflow-y: auto', tall(), text('vùng cuộn thò ra ngoài')),
      box(`${full} overflow: auto`, text('tràn ngang', 'margin-left: 100vw')),
    );
    document.body.append(host);
  });
  const found = (await clippedText(win)).flatMap((p) => /"mẫu (.*)"$/.exec(p)?.[1] ?? []);
  await win.evaluate(() => document.getElementById('e2e-clip')?.remove());
  return found;
}
/** Các khung mẫu phải bị báo; khung còn lại, "cuộn tới được", thì không. */
export const UNREACHABLE = ['vùng không cuộn', 'khung ở giữa cắt mất', 'đứng yên khi cuộn', 'vùng cuộn thò ra ngoài', 'tràn ngang'];
