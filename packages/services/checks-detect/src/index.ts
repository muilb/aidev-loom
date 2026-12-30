// @aidev/service-checks-detect — bộ dò của đề xuất `checks.yaml` (F08 R13; ADR-029). Hàm thuần: không đọc file, không chạy lệnh, không mạng.
import { dotnet } from './dotnet.ts';
import { go } from './go.ts';
import { java } from './java.ts';
import { node } from './node.ts';
import { php } from './php.ts';
import { python } from './python.ts';
import { rust } from './rust.ts';
import type { Detector } from './types.ts';

export const PACKAGE_NAME = '@aidev/service-checks-detect';

/** Thứ tự ghi vào file đề xuất. */
export const DETECTORS: readonly Detector[] = [node, php, java, dotnet, python, go, rust];
export type { Detected, Detector, Ecosystem, ProposalNote, ProposedCommand, RootFiles } from './types.ts';
