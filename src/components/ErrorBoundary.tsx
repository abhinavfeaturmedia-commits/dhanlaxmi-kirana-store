import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { StoreLogo } from './StoreLogo';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected application error.' };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F4F6FB] flex items-center justify-center p-6">
          <div className="max-w-md w-full apple-modal-panel rounded-3xl p-7 text-center animate-modal-in">
            <div className="flex items-center justify-center gap-2.5 mb-4">
              <StoreLogo size="md" decorative />
              <div className="w-10 h-10 rounded-xl bg-[#F0F9F1] text-[#0C831F] flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
            </div>
            <h2 className="text-lg font-extrabold text-neutral-950 tracking-tight">Something interrupted the store</h2>
            <p className="mt-2 text-sm text-neutral-500 break-words leading-relaxed">
              {this.state.message.slice(0, 260)}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="mt-6 inline-flex items-center justify-center gap-2 rounded-full apple-btn-primary px-6 py-2.5 text-sm font-bold min-h-[44px] cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Reload Dhanlaxmi Kirana Store
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
