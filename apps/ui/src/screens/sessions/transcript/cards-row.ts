// Chỗ cho màn bên ngoài đưa phần hiển thị khối thẻ vào hội thoại; hội thoại không biết gì về Bảng việc. `null` = khối chỉ là chữ.
import { createContext, type ReactNode } from 'react';
import type { CardsRow } from './model.ts';

export const CardsRowContext = createContext<((row: CardsRow) => ReactNode) | null>(null);
