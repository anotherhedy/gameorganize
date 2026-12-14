import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  declare props: ErrorBoundaryProps;
  state: ErrorBoundaryState = { hasError: false, error: null };

  constructor(props: ErrorBoundaryProps) {
    super(props);
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary] 渲染异常:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0a0a12] text-gray-200 flex flex-col items-center justify-center gap-5 p-6 text-center">
          <div className="w-16 h-16 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center">
            <AlertTriangle size={32} className="text-red-400" />
          </div>
          <div className="space-y-2 max-w-md">
            <h1 className="text-xl font-bold text-white">档案库渲染出现异常</h1>
            <p className="text-xs text-gray-400 break-words">
              {this.state.error?.message || '页面遇到未知错误，刷新后通常可恢复。'}
            </p>
          </div>
          <button
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 bg-purple-600/20 border border-purple-500/30 text-purple-300 rounded-xl text-sm font-bold hover:bg-purple-600/30 transition-all flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw size={14} /> 重新加载页面
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
