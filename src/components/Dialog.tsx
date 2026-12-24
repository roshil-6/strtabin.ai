import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './Dialog.css';
export default function Dialog({ title, close, children, busy = false }: { title: string; close: () => void; children: ReactNode; busy?: boolean }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [previous] = useState(() => document.activeElement as HTMLElement | null);
    // React's autoFocus runs while the dialog is still closed, so fields that want focus are marked instead.
    useEffect(() => { dialog.current?.showModal(); dialog.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus(); return () => { if (previous?.isConnected) previous.focus(); }; }, [previous]);
    return <dialog ref={dialog} className="dialog" aria-labelledby="dialog-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }} onClick={event => { if (event.target === event.currentTarget && !busy) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close(); } }}><header><h2 id="dialog-title">{title}</h2><button type="button" aria-label="Close dialog" disabled={busy} onClick={close}><X size={19} /></button></header>{children}</dialog>;
}
