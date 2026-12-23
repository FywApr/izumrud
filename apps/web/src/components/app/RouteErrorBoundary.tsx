import { Component, type ReactNode } from 'react';
import { RouteErrorView } from '@/pages/NotFoundPage';

interface Props {
  /** Меняется при навигации: ошибка сбрасывается, и меню остаётся рабочим. */
  resetKey: string;
  children: ReactNode;
}

interface State {
  error: unknown;
  hasError: boolean;
  resetKey: string;
}

/**
 * Граница ошибок области содержимого внутри оболочки: при сбое страницы (например, не загрузился чанк)
 * меню и шапка остаются, а ошибка показывается на месте страницы.
 */
export class RouteErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, hasError: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error, hasError: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) {
      return { resetKey: props.resetKey, error: null, hasError: false };
    }
    return null;
  }

  override render() {
    return this.state.hasError ? <RouteErrorView error={this.state.error} /> : this.props.children;
  }
}
