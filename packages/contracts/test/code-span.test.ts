import { expect, it } from 'vitest';
import { codeSpan } from '../src/index.ts';

it('đoạn mã một dòng: hàng rào dài hơn mọi dãy dấu mã trong chữ', () => {
  expect(['src/a.ts', 'a`b', '`a``b'].map(codeSpan)).toEqual(['`src/a.ts`', '`` a`b ``', '``` `a``b ```']);
});
