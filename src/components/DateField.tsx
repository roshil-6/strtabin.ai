import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type Ref } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import { addDays, addMonths, dateKey, monthGrid, parseDateKey, QUARTER_HOURS, timeLabel } from '../lib/dateGrid';
import Popover from './Popover';
import { OptionList } from './Select';

const readable = (value: string, options: Intl.DateTimeFormatOptions) => parseDateKey(value)?.toLocaleDateString([], options) || '';

/** A date chooser with the app's own calendar. */
export function DateField({ value, onChange, label, min, max, disabled, required, small, placeholder = 'Choose a date' }: {
    value: string; onChange: (value: string) => void; label?: string; min?: string; max?: string; disabled?: boolean; required?: boolean; small?: boolean; placeholder?: string;
}) {
    const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
    const [open, setOpen] = useState(false);
    const text = readable(value, { day: 'numeric', month: 'short', year: 'numeric' });
    return <>
        <button ref={setAnchor} type="button" className={`field-trigger ${small ? 'is-small' : ''}`} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-label={label ? `${label}: ${text || placeholder}` : undefined} onClick={() => setOpen(shown => !shown)}>
            <span data-empty={!text || undefined}>{text || placeholder}</span><CalendarDays size={small ? 15 : 17} aria-hidden="true" />
        </button>
        {open && <Popover anchor={anchor} close={() => setOpen(false)} className="calendar-pop" sheet role="dialog" aria-label={label || 'Choose a date'}>
            <Calendar value={value} min={min} max={max} clearable={!required} pick={next => { setOpen(false); anchor?.focus(); if (next !== value) onChange(next); }} />
        </Popover>}
    </>;
}

function Calendar({ value, min, max, clearable, pick }: { value: string; min?: string; max?: string; clearable: boolean; pick: (value: string) => void }) {
    const today = dateKey(new Date());
    const allowed = (day: string) => (!min || day >= min) && (!max || day <= max);
    const [focus, setFocus] = useState(() => parseDateKey(value) ? value : allowed(today) ? today : min || max || today);
    const grid = useRef<HTMLDivElement>(null);
    const moved = useRef(true);
    useEffect(() => { if (moved.current) grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true }); moved.current = false; }, [focus]);
    const onKeyDown = (event: KeyboardEvent) => {
        const next = event.key === 'ArrowLeft' ? addDays(focus, -1) : event.key === 'ArrowRight' ? addDays(focus, 1) : event.key === 'ArrowUp' ? addDays(focus, -7) : event.key === 'ArrowDown' ? addDays(focus, 7)
            : event.key === 'PageUp' ? addMonths(focus, -1) : event.key === 'PageDown' ? addMonths(focus, 1) : '';
        if (!next) return;
        event.preventDefault();
        moved.current = true;
        setFocus(next);
    };
    const days = monthGrid(focus);
    return <>
        <header><button type="button" aria-label="Previous month" onClick={() => setFocus(addMonths(focus, -1))}><ChevronLeft size={19} /></button><strong aria-live="polite">{readable(focus, { month: 'long', year: 'numeric' })}</strong><button type="button" aria-label="Next month" onClick={() => setFocus(addMonths(focus, 1))}><ChevronRight size={19} /></button></header>
        <div ref={grid} className="calendar-grid" role="group" aria-label="Days" onKeyDown={onKeyDown}>
            {days.slice(0, 7).map(day => <span key={day} aria-hidden="true">{readable(day, { weekday: 'short' }).slice(0, 2)}</span>)}
            {days.map(day => <button key={day} type="button" tabIndex={day === focus ? 0 : -1} disabled={!allowed(day)} data-outside={day.slice(0, 7) !== focus.slice(0, 7) || undefined} aria-current={day === today ? 'date' : undefined} aria-pressed={day === value}
                aria-label={readable(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} onClick={() => pick(day)}>{Number(day.slice(8))}</button>)}
        </div>
        <footer><button type="button" disabled={!allowed(today)} onClick={() => pick(today)}>Today</button>{clearable && value && <button type="button" onClick={() => pick('')}>Clear</button>}</footer>
    </>;
}

/** Type a time, or open the clock for a list in quarter hours. */
export function TimeField({ value, onChange, inputRef, ...input }: { value: string; onChange: (value: string) => void; inputRef?: Ref<HTMLInputElement> } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & { 'data-focus-id'?: string }) {
    const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
    const [open, setOpen] = useState(false);
    const listId = useId();
    const nearest = /^\d\d:\d\d/.test(value) ? `${value.slice(0, 3)}${String(Math.floor(Number(value.slice(3, 5)) / 15) * 15).padStart(2, '0')}` : '09:00';
    return <span ref={setAnchor} className="time-field">
        <input {...input} ref={inputRef} type="time" value={value} onChange={event => onChange(event.target.value)} />
        <button type="button" className="time-open" disabled={input.disabled} aria-label={`Choose from a list${input['aria-label'] ? `: ${input['aria-label']}` : ''}`} aria-haspopup="listbox" aria-expanded={open} onClick={event => { event.preventDefault(); setOpen(shown => !shown); }}><Clock size={16} /></button>
        {open && <Popover anchor={anchor} close={() => setOpen(false)} matchWidth sheet><OptionList id={listId} label="Times" value={nearest} options={QUARTER_HOURS.map(time => ({ value: time, label: timeLabel(time) }))} leave={() => setOpen(false)} pick={next => { setOpen(false); onChange(next); }} /></Popover>}
    </span>;
}
