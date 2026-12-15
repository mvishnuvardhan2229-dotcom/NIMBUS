import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from './Button';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
  readonly message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'Something unexpected happened.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error state is rendered directly to the user with a safe reload path.
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="arena-shell-bg flex min-h-screen items-center justify-center px-4 py-12">
        <div className="tactile-card-lg w-full max-w-md rounded-3xl p-8 text-center">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border-2 border-[#1D1628] bg-[#FDE5E4] text-[#E64946]">
            <AlertTriangle className="h-7 w-7" />
          </div>
          <h1 className="mt-5 font-display text-2xl font-black text-[#1D1628]">
            Whoa, quick hiccup!
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#544C63]">{this.state.message}</p>
          <div className="mt-6 flex justify-center">
            <Button
              onClick={() => window.location.reload()}
              leftIcon={<RotateCcw className="h-4 w-4" />}
            >
              Reload NIMBUS
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
