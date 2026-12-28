import { useState } from 'react';
import { Check, Search } from 'lucide-react';
import type { ChatUser } from '../../services/chatService';
import { personName } from '../../store/useChats';
import ChatAvatar from './ChatAvatar';

export default function PeoplePicker({ people, selected, onChange }: { people: ChatUser[]; selected: number[]; onChange: (ids: number[]) => void }) {
    const [query, setQuery] = useState('');
    const search = query.trim().toLowerCase();
    const shown = people.filter(person => `${person.username || ''} ${person.email || ''}`.toLowerCase().includes(search));
    return <div className="chat-people">
        {people.length > 6 && <label className="chat-search"><Search size={17} aria-hidden="true" /><input type="search" value={query} placeholder="Search people" aria-label="Search people" onChange={event => setQuery(event.target.value)} /></label>}
        {shown.map(person => {
            const on = selected.includes(person.id);
            return <button key={person.id} type="button" className="chat-row chat-row-small" role="checkbox" aria-checked={on} onClick={() => onChange(on ? selected.filter(id => id !== person.id) : [...selected, person.id])}>
                <ChatAvatar photo={person.avatar_url} name={personName(person)} size={40} /><span className="chat-row-body"><strong>{personName(person)}</strong></span><i className="chat-check" data-on={on || undefined}>{on && <Check size={14} />}</i>
            </button>;
        })}
        {!shown.length && <p className="chat-empty">{people.length ? 'Nobody matches.' : 'Nobody here yet.'}</p>}
    </div>;
}
