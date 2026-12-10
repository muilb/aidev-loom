// Vòng focus F6 / Shift+F6 (F16 R13, R16): thanh icon → sidebar → khung chính → thanh trạng thái.
// Mỗi vùng là phần tử `[data-region]` trong khung; vùng ẩn (sidebar đóng) bị bỏ qua.

export const REGION_ORDER = ['iconbar', 'sidebar', 'main', 'statusbar'] as const;
export type Region = (typeof REGION_ORDER)[number];

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isShown(el: HTMLElement): boolean {
  return !el.closest('[hidden]');
}

function regionEl(root: ParentNode, region: Region): HTMLElement | null {
  const el = root.querySelector<HTMLElement>(`[data-region="${region}"]`);
  return el && isShown(el) ? el : null;
}

/** Vùng chứa phần tử đang focus (null nếu ngoài khung). */
export function currentRegion(active: Element | null): Region | null {
  const r = active?.closest<HTMLElement>('[data-region]')?.dataset.region;
  return (REGION_ORDER as readonly string[]).includes(r ?? '') ? (r as Region) : null;
}

/** Vùng kế tiếp (đi vòng), bỏ qua vùng đang ẩn. */
export function nextRegion(root: ParentNode, from: Region | null, dir: 1 | -1): Region | null {
  const n = REGION_ORDER.length;
  const start = from === null ? (dir === 1 ? -1 : 0) : REGION_ORDER.indexOf(from);
  for (let i = 1; i <= n; i++) {
    const r = REGION_ORDER[(((start + dir * i) % n) + n) % n] as Region;
    if (regionEl(root, r)) return r;
  }
  return null;
}

/**
 * Focus vào một vùng: phần tử được đánh dấu `[data-region-focus]` (vd. icon màn đang mở), không có thì phần tử
 * focus được đầu tiên đang hiện, không có nữa thì chính vùng (`tabindex=-1`).
 */
export function focusRegion(root: ParentNode, region: Region): boolean {
  const el = regionEl(root, region);
  if (!el) return false;
  const preferred = el.querySelector<HTMLElement>('[data-region-focus]');
  const first = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].find(isShown);
  (preferred ?? first ?? el).focus();
  return true;
}
