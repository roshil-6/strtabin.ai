import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Keeps navigation and chat usable when one page fails; moving to another page clears the error. */
export default class PageBoundary extends Component<{ page: string; children: ReactNode }, { failed: string | null }> {
    state: { failed: string | null } = { failed: null };
    static getDerivedStateFromError() { return { failed: '' }; }
    componentDidCatch(error: Error, info: ErrorInfo) { console.error('Page failed:', error, info); }
    componentDidUpdate(previous: { page: string }) {
        if (this.state.failed !== null && previous.page !== this.props.page) this.setState({ failed: null });
    }
    render() {
        if (this.state.failed === null) return this.props.children;
        return <main className="min-h-[100dvh] theme-page flex items-center justify-center p-6">
            <div role="alert" className="max-w-md text-center space-y-4">
                <h1 className="text-xl font-semibold">This page didn’t open</h1>
                <p className="text-[var(--text-muted)]">Check your connection, then reload. Your work is saved.</p>
                <button type="button" onClick={() => window.location.reload()} className="min-h-[44px] px-5 rounded-xl bg-primary text-black font-semibold">Reload</button>
            </div>
        </main>;
    }
}
