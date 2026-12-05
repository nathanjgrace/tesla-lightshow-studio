// Last line of defense: if the editor crashes while drawing, say so plainly
// and offer a way back. Shows are autosaved, so reloading loses nothing.

import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash">
        <div className="crash-card">
          <span className="brand-mark" />
          <h1>Something went wrong</h1>
          <p className="muted">
            The editor hit an unexpected problem. Your shows are saved in this browser as you work, so reloading should bring you right back.
          </p>
          <pre>{error.message}</pre>
          <div className="crash-actions">
            <button className="primary" onClick={() => location.reload()}>
              Reload
            </button>
            <a className="button" href="https://github.com/nathanjgrace/tesla-lightshow-studio/issues/new" target="_blank" rel="noreferrer">
              Report this problem
            </a>
          </div>
        </div>
      </div>
    );
  }
}
