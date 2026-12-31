// Vẽ lại ảnh trước khi gửi sang engine (F18 R6): cạnh dài vừa trần, thành PNG hoặc JPEG. Vẽ lại cũng bỏ luôn thông tin ẩn của ảnh gốc
// (vị trí chụp, máy chụp); GIF lấy hình đầu.
import { ATTACHMENT_LIMITS, type ImageMediaType } from '@aidev/contracts';
import { imageHead } from './image-head.ts';
import { AttachmentProblem } from './problem.ts';

const L = ATTACHMENT_LIMITS;
/** PNG quá nặng thì thử JPEG, giảm dần chất lượng; vẫn quá thì báo, không thu nhỏ thêm. */
const JPEG_QUALITY = [0.9, 0.75, 0.6];

export interface OpenImage {
  width: number;
  height: number;
  encode(width: number, height: number, type: ImageMediaType, quality?: number): Promise<Blob | null>;
  close(): void;
}

/** Ảnh đã xoay đúng chiều theo thông tin chụp, vì sau khi vẽ lại thông tin đó không còn. */
export async function openImage(file: Blob): Promise<OpenImage> {
  const bitmap = await createImageBitmap(file);
  return {
    width: bitmap.width,
    height: bitmap.height,
    encode(width, height, type, quality) {
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width, height });
      const g = canvas.getContext('2d');
      if (!g) return Promise.resolve(null);
      if (type === 'image/jpeg') {
        // JPEG không có nền trong suốt: để trống thì thành nền đen.
        g.fillStyle = 'white';
        g.fillRect(0, 0, width, height);
      }
      g.imageSmoothingQuality = 'high';
      g.drawImage(bitmap, 0, 0, width, height);
      return new Promise((done) => canvas.toBlob(done, type, quality));
    },
    close: () => bitmap.close(),
  };
}

export async function redrawImage(file: Blob, open: (file: Blob) => Promise<OpenImage> = openImage): Promise<Uint8Array<ArrayBuffer>> {
  if (file.size > L.sourceImageBytes) throw new AttachmentProblem('source_too_large');
  const head = imageHead(new Uint8Array(await file.arrayBuffer()));
  if (!head) throw new AttachmentProblem('unsupported_type');
  if (head.width * head.height > L.sourceImagePixels) throw new AttachmentProblem('too_many_pixels');
  const image = await open(file).catch(() => {
    throw new AttachmentProblem('unreadable_image');
  });
  try {
    const scale = Math.min(1, L.imageEdge / Math.max(image.width, image.height));
    const [width, height] = [image.width, image.height].map((n) => Math.max(1, Math.round(n * scale))) as [number, number];
    const tries: [ImageMediaType, number?][] = [...(head.type === 'jpeg' ? [] : [['image/png'] as [ImageMediaType]]), ...JPEG_QUALITY.map((q): [ImageMediaType, number] => ['image/jpeg', q])];
    for (const [type, quality] of tries) {
      const blob = await image.encode(width, height, type, quality);
      if (!blob) throw new AttachmentProblem('unreadable_image');
      if (blob.size <= L.imageBytes) return new Uint8Array(await blob.arrayBuffer());
    }
    throw new AttachmentProblem('image_too_large');
  } finally {
    image.close();
  }
}
