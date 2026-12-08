import React from 'react';

// Egy render-hiba eddig az egész appot fehér képernyővé tette. Ez a határ elkapja,
// és egy barátságos újratöltő felületet mutat helyette.
// compact: kisebb, beágyazott változat (pl. a chat élő térképe helyett), az app többi része működik tovább.
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    try {
      console.error('[Kaláka] Render hiba:', error, info?.componentStack);
    } catch {}
  }

  handleRetry = () => {
    if (this.props.compact) {
      this.setState({ hasError: false });
    } else {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    if (this.props.compact) {
      return (
        <div className="w-full h-48 flex flex-col items-center justify-center gap-2 text-xs font-semibold text-[#5C6B62] px-4 text-center">
          <span>{this.props.message || 'Ez a rész most nem tölthető be.'}</span>
          <button
            type="button"
            onClick={this.handleRetry}
            className="bg-white border border-[#DFD9CE] text-[#18261F] font-bold px-3 py-1.5 rounded-xl"
          >
            Újra
          </button>
        </div>
      );
    }

    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-limestone p-6 pt-[calc(1.5rem+env(safe-area-inset-top))]">
        <div className="max-w-sm w-full bg-white border border-[#DFD9CE] rounded-3xl p-6 text-center shadow-sm space-y-3">
          <div className="text-base font-extrabold text-[#18261F]">Valami elakadt</div>
          <p className="text-sm text-[#4A5850] leading-relaxed">
            Az alkalmazás egy része nem töltődött be rendesen. Ez legtöbbször egy frissítés után
            fordul elő. Az adataid megvannak.
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="w-full bg-pilis hover:bg-pilis-light text-white font-bold py-2.5 rounded-xl text-sm"
          >
            Újratöltés
          </button>
        </div>
      </div>
    );
  }
}
