import { emergencyLine } from '@/lib/place';
import { reportFault } from '@/lib/faults';
import { Component, type ReactNode } from 'react';

/** A page that cannot open (no network, or a fault) never blanks the whole app. */
export class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error('page failed', error); reportFault(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    const offline = !navigator.onLine;
    return (
      <div role="alert" className="mx-auto mt-10 max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-7 text-center">
        <p className="font-display text-xl font-semibold text-[#0F172A]">{offline ? 'No connection' : 'This page did not open'}</p>
        <p className="mt-2 text-sm text-[#475569]">{offline ? 'This page needs the network the first time. Your current trip and orders stay available.' : 'Try again. If it keeps happening, tell us in Help & support.'}</p>
        <button onClick={() => window.location.reload()} className="mt-5 w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white">Try again</button>
        <p className="mt-4 text-xs text-[#5B6B82]"><span>Emergency:</span> <span translate="no">{emergencyLine()}</span></p>
      </div>
    );
  }
}
