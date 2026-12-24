import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './Popover.css';

const GAP = 6, EDGE = 8;

/**
 * A panel attached to a control. It is drawn outside the page flow, so scrolling
 * containers never cut it off, and it opens upwards when there is no room below.
 */
export default function Popover({ anchor, close, children, className = '', matchWidth = false, sheet = false, above = false, ...rest }: {
    anchor: HTMLElement | null; close: () => void; children: ReactNode; className?: string;
    /** At least as wide as the control. */
    matchWidth?: boolean;
    /** Slide up from the bottom on phones. */
    sheet?: boolean;
    /** Open upwards when there is room, so what is below stays visible. */
    above?: boolean; id?: string; role?: string; 'aria-label'?: string;
}) {
    const panel = useRef<HTMLDivElement>(null);
    const latestClose = useRef(close);
    useEffect(() => { latestClose.current = close; }, [close]);
    const [asSheet] = useState(() => sheet && window.innerWidth < 640);
    const [place, setPlace] = useState<CSSProperties>({ opacity: 0, top: 0, left: 0 });

    useLayoutEffect(() => {
        if (asSheet || !anchor || !panel.current) return;
        const element = panel.current;
        const update = () => {
            const box = anchor.getBoundingClientRect();
            const width = Math.max(element.offsetWidth, matchWidth ? box.width : 0);
            const below = window.innerHeight - box.bottom - GAP - EDGE, roomAbove = box.top - GAP - EDGE;
            const up = above ? roomAbove > element.scrollHeight : element.scrollHeight > below && roomAbove > below;
            setPlace({
                left: Math.max(EDGE, Math.min(box.left, window.innerWidth - width - EDGE)),
                ...(up ? { bottom: window.innerHeight - box.top + GAP, top: 'auto' } : { top: box.bottom + GAP }),
                maxHeight: Math.min(380, Math.max(120, up ? roomAbove : below)), minWidth: matchWidth ? box.width : undefined,
            });
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(element);
        window.addEventListener('resize', update);
        document.addEventListener('scroll', update, true);
        return () => { observer.disconnect(); window.removeEventListener('resize', update); document.removeEventListener('scroll', update, true); };
    }, [anchor, asSheet, matchWidth, above]);

    useEffect(() => {
        const element = panel.current;
        const outside = (event: Event) => { const target = event.target as Node; if (!element?.contains(target) && !anchor?.contains(target)) latestClose.current(); };
        const escape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            // Close only this, not the dialog or panel behind it.
            event.preventDefault(); event.stopPropagation();
            latestClose.current();
            anchor?.focus();
        };
        // Other menus close on outside presses; a press in here is not outside for them.
        const keep = (event: Event) => event.stopPropagation();
        document.addEventListener('pointerdown', outside, true);
        window.addEventListener('keydown', escape, true);
        element?.addEventListener('pointerdown', keep);
        element?.addEventListener('mousedown', keep);
        return () => {
            document.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', escape, true);
            element?.removeEventListener('pointerdown', keep); element?.removeEventListener('mousedown', keep);
        };
    }, [anchor]);

    // Inside an open dialog everything outside it is unreachable, so the panel must live in the dialog too.
    return createPortal(<>
        {asSheet && <div className="pop-shade" aria-hidden="true" onClick={event => { event.preventDefault(); event.stopPropagation(); close(); }} />}
        <div ref={panel} {...rest} className={`pop ${className}`} data-sheet={asSheet || undefined} style={asSheet ? undefined : place}
            onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>{children}</div>
    </>, anchor?.closest('dialog') ?? document.body);
}
