// "Bắt đầu từ" ở đầu cột phải (F02 R7b): branch base, hoặc một PR đang mở. Đã chọn PR thì phần này thay cho ô base.
import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckConsent } from './CheckConsent.tsx';
import { PrPicker } from './PrPicker.tsx';
import { PrSummary } from './PrSummary.tsx';
import type { FromPr } from './useFromPr.ts';
import './from-pr.css';

export function FromPrPanel({ pr, onDropCard }: { pr: FromPr; onDropCard: (() => void) | undefined }) {
  const { t } = useTranslation('f10');
  const name = useId();
  const body = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // Chọn PR, quay lại danh sách hay bỏ nội dung thẻ thì ô vừa bấm mất: giữ focus trong phần này để người dùng bàn phím đi tiếp được (NFR-09).
  useEffect(() => {
    if (moved.current) body.current?.focus();
    moved.current = false;
  }, [pr.prUrl, onDropCard === undefined]);
  const keepFocus = <A extends unknown[]>(run: (...a: A) => void) => (...a: A) => {
    moved.current = true;
    run(...a);
  };
  if (!pr.available) return null;
  return (
    <fieldset className="ns-base fp-panel">
      <legend>{t('start.label')}</legend>
      <label>
        <input type="radio" name={name} checked={!pr.on} onChange={() => pr.setOn(false)} /> {t('start.base')}
      </label>
      <label>
        <input type="radio" name={name} checked={pr.on} onChange={() => pr.setOn(true)} /> {t('start.pr')}
      </label>
      {pr.on && (
        <div ref={body} className="fp-body" tabIndex={-1}>
          {pr.prUrl === undefined ? <PrPicker open={pr.open} onReload={pr.reload} onChoose={keepFocus(pr.choosePr)} /> : <PrSummary pr={pr} onOther={keepFocus(pr.clearPr)} onDropCard={onDropCard && keepFocus(onDropCard)} />}
          <p className="ns-hint">{t('start.claudeOnly')}</p>
          {pr.runsChecks && pr.source && <CheckConsent source={pr.source} allowed={pr.allowed} onAllow={pr.allow} />}
        </div>
      )}
    </fieldset>
  );
}
