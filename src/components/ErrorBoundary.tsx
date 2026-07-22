import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Catches render/lifecycle errors so a crash shows a message, not a blank window. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Clipwell crashed:", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="stage">
          <div className="app">
            <div className="titlebar">
              <div className="brand">Clipwell</div>
            </div>
            <div className="screen">
              <section className="pad">
                <p className="lbl">Something went wrong</p>
                <h2 className="t">The app hit an unexpected error</h2>
                <p className="sub">
                  It's been logged to the console. You can reload the window to
                  start over.
                </p>
                <p className="err" style={{ marginTop: 16 }}>
                  {this.state.error.message}
                </p>
                <div className="actions" style={{ marginTop: 16 }}>
                  <button
                    className="btn primary"
                    onClick={() => this.setState({ error: null })}
                  >
                    Try again
                  </button>
                </div>
              </section>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
