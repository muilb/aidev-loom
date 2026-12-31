// Không đọc được quy tắc hoặc skill của nhóm ở branch base (F07 R1d): một câu cho hộp Session mới, Xem trước và màn chọn góp ý trên PR.
import type { ApiError } from '@aidev/contracts';
import { tKey } from '../i18n/keys.ts';
import { visibleName } from './visibleText.ts';

/** Khoá của câu báo và tham số của nó; lỗi khác → undefined. */
export function teamRulesText({ reason, details }: ApiError): [key: string, params: { branch: string }] | undefined {
  if (reason !== 'team_rules_unreadable') return undefined;
  const branch = details?.['lostBase'];
  return typeof branch === 'string' ? [tKey('f02:error.reason.team_rules_no_base'), { branch: visibleName(branch) }] : [tKey('f02:error.reason.team_rules_unreadable'), { branch: '' }];
}
