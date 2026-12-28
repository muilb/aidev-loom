/** Phần tử đang bị CSS ẩn (thẻ dạng thanh, F03 R3b). Bề rộng do `@container` quyết nên JS hỏi kết quả, không tự đo. */
export function isHidden(el: Element | null): boolean {
  return el?.checkVisibility?.() === false;
}
