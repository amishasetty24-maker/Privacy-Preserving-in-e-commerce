import React from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class FirebaseErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-zinc-900 border border-red-800/60 rounded-xl p-6 space-y-4">
            <h1 className="text-lg font-semibold text-red-300">Application Error</h1>
            <p className="text-xs text-zinc-300 font-mono break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-4 py-2 bg-zinc-100 text-zinc-950 text-xs font-semibold rounded-lg hover:bg-white"
            >
              Recover View
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
