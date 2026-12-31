// Chặn lỗi lúc vẽ (T-12-72): component bên trong ném lỗi thì chỉ vùng này đổi thành khung báo lỗi, phần còn lại của app vẫn
// dùng được. Khung đặt một cái cho mỗi vùng (màn, sidebar, hộp thoại, thanh trạng thái) và một cái ở gốc cửa sổ.
// React chỉ đưa vào đây lỗi lúc vẽ và trong effect; lỗi trong hàm xử lý sự kiện không làm mất giao diện nên không tới đây.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraftStore } from '../shell/drafts.ts';
import { reloadWindow, reportRenderError, reportRenderRecovered, type RenderArea } from '../shell/render-errors.ts';
import { AttemptContext, nextAttempt } from './retry-lazy.ts';
import './render-guard.css';

export interface RenderGuardProps {
  area: RenderArea;
  /** Đối tượng đang xem: đổi sang giá trị khác thì vẽ lại, không giữ lỗi của đối tượng trước. */
  resetKey?: string | null | undefined;
  /** Nút thêm trong khung báo lỗi (hộp thoại: nút đóng). */
  actions?: ReactNode;
  children: ReactNode;
}

interface State {
  failed: boolean;
  /** Đổi mỗi lần vẽ lại, để phần nạp lười đã tải hỏng tải lại. */
  attempt: number;
  resetKey: RenderGuardProps['resetKey'];
}

export class RenderGuard extends Component<RenderGuardProps, State> {
  override state: State = { failed: false, attempt: nextAttempt(), resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: RenderGuardProps, state: State): Partial<State> | null {
    if (props.resetKey === state.resetKey) return null;
    return { resetKey: props.resetKey, ...(state.failed && { failed: false, attempt: nextAttempt() }) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    reportRenderError(this.props.area, error, info.componentStack ?? '');
  }

  override componentDidUpdate(_: RenderGuardProps, before: State): void {
    if (this.props.area === 'window' && before.failed && !this.state.failed) reportRenderRecovered();
  }

  override render(): ReactNode {
    if (!this.state.failed) return <AttemptContext.Provider value={this.state.attempt}>{this.props.children}</AttemptContext.Provider>;
    return <RenderFailed area={this.props.area} actions={this.props.actions} onRetry={() => this.setState({ failed: false, attempt: nextAttempt() })} />;
  }
}

function RenderFailed({ area, actions, onRetry }: { area: RenderArea; actions: ReactNode; onRetry(): void }) {
  const { t } = useTranslation();
  const unsaved = useDraftStore().count('');
  const whole = area === 'window';
  const retry = (
    <button type="button" className="sh-btn sh-btn-primary" onClick={onRetry}>
      {t('renderError.retry')}
    </button>
  );
  // Thanh trạng thái chỉ cao một dòng.
  if (area === 'statusbar') {
    return (
      <div className="render-failed-line" role="alert">
        {t('renderError.part')} {retry}
      </div>
    );
  }
  return (
    <div className="render-failed" role="alert">
      <p className="render-failed-title">{t(whole ? 'renderError.window' : 'renderError.part')}</p>
      <p className="sh-hint">{t(whole ? 'renderError.safe' : 'renderError.others')}</p>
      {unsaved > 0 && <p className="sh-hint">{t('renderError.unsaved', { count: unsaved })}</p>}
      <div className="render-failed-actions">
        {retry}
        <button type="button" className="sh-btn" onClick={reloadWindow}>
          {t('renderError.reload')}
        </button>
        {actions}
      </div>
    </div>
  );
}
