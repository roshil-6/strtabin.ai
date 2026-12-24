import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import Popover from './Popover';

export type SelectOption = { value: string; label: string; detail?: string; disabled?: boolean };
const SEARCH_FROM = 9;

/** The app's dropdown. Long lists get a search box; phones get a bottom sheet. */
export default function Select({ value, options, onChange, label, id, disabled, small, placeholder = 'Choose…', className = '' }: {
    value: string; options: SelectOption[]; onChange: (value: string) => void;
    /** Needed when no visible <label> wraps the field. */
    label?: string; id?: string; disabled?: boolean; small?: boolean; placeholder?: string; className?: string;
}) {
    const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
    const [open, setOpen] = useState(false);
    const listId = useId();
    const current = options.find(option => option.value === value);
    const pick = (next: string) => { setOpen(false); anchor?.focus(); if (next !== value) onChange(next); };
    return <>
        <button ref={setAnchor} id={id} type="button" className={`field-trigger ${small ? 'is-small' : ''} ${className}`} disabled={disabled}
            aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={label ? `${label}: ${current?.label || placeholder}` : undefined}
            onClick={event => { event.stopPropagation(); setOpen(shown => !shown); }}
            onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); } }}>
            <span data-empty={!current || undefined}>{current?.label || placeholder}</span><ChevronDown className="field-chevron" size={small ? 15 : 17} aria-hidden="true" />
        </button>
        {open && <Popover anchor={anchor} close={() => setOpen(false)} matchWidth sheet><OptionList id={listId} label={label || 'Options'} value={value} options={options} pick={pick} leave={() => setOpen(false)} /></Popover>}
    </>;
}

export function OptionList({ id, label, value, options, pick, leave }: { id: string; label: string; value: string; options: SelectOption[]; pick: (value: string) => void; leave: () => void }) {
    const [query, setQuery] = useState('');
    const searchable = options.length >= SEARCH_FROM;
    const shown = options.filter(option => `${option.label} ${option.detail || ''}`.toLowerCase().includes(query.trim().toLowerCase()));
    const [active, setActive] = useState(() => Math.max(0, options.findIndex(option => option.value === value)));
    const list = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
    const typed = useRef({ text: '', at: 0 });
    const index = Math.min(active, Math.max(0, shown.length - 1));
    // Phones would raise the keyboard over the list, so the search box waits for a tap there.
    useEffect(() => { (searchable && window.matchMedia('(pointer: fine)').matches ? search.current : list.current)?.focus({ preventScroll: true }); }, [searchable]);
    useEffect(() => { list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' }); }, [index, query]);
    const step = (from: number, by: number) => {
        for (let count = 0, at = from; count < shown.length; count++) { at = (at + by + shown.length) % shown.length; if (!shown[at].disabled) return at; }
        return from;
    };
    const onKeyDown = (event: KeyboardEvent) => {
        if (event.nativeEvent.isComposing) return;
        const inSearch = event.target === search.current;
        if (event.key === 'ArrowDown') { event.preventDefault(); setActive(step(index, 1)); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(step(index, -1)); }
        else if (!inSearch && event.key === 'Home') { event.preventDefault(); setActive(step(-1, 1)); }
        else if (!inSearch && event.key === 'End') { event.preventDefault(); setActive(step(shown.length, -1)); }
        else if (event.key === 'Enter' || (!inSearch && event.key === ' ')) { event.preventDefault(); const option = shown[index]; if (option && !option.disabled) pick(option.value); }
        else if (event.key === 'Tab') leave();
        else if (!inSearch && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            const now = event.timeStamp;
            typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + event.key.toLowerCase(), at: now };
            const found = shown.findIndex(option => !option.disabled && option.label.toLowerCase().startsWith(typed.current.text));
            if (found >= 0) setActive(found);
        }
    };
    const activeId = shown[index] ? `${id}-${index}` : undefined;
    return <div onKeyDown={onKeyDown} style={{ display: 'contents' }}>
        {searchable && <label className="pick-search"><Search size={16} aria-hidden="true" /><input ref={search} value={query} placeholder="Search" aria-label={`Search ${label.toLowerCase()}`} aria-controls={id} aria-activedescendant={activeId} onChange={event => { setQuery(event.target.value); setActive(0); }} /></label>}
        <div ref={list} id={id} className="pick-list" role="listbox" tabIndex={-1} aria-label={label} aria-activedescendant={activeId}>
            {shown.map((option, at) => <div key={option.value} id={`${id}-${at}`} role="option" className="pick-option" aria-selected={option.value === value} aria-disabled={option.disabled || undefined} data-active={at === index || undefined}
                onPointerMove={() => { if (at !== index) setActive(at); }} onClick={() => { if (!option.disabled) pick(option.value); }}>
                <span>{option.label}{option.detail && <small>{option.detail}</small>}</span>{option.value === value && <Check size={17} aria-hidden="true" />}
            </div>)}
            {!shown.length && <p className="pick-none">Nothing matches your search.</p>}
        </div>
    </div>;
}
