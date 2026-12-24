import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { writeWritingBlocks } from '../lib/writingBranches';

const MAX_BRANCHES = 6;

/** Topic and branches, returned as a writing block. */
export default function BranchForm({ action, onInsert }: { action: string; onInsert: (block: string) => void }) {
    const [topic, setTopic] = useState('');
    const [items, setItems] = useState(['', '', '']);
    return <form className="dialog-form branch-form" onSubmit={event => {
        event.preventDefault(); event.stopPropagation();
        if (!topic.trim()) return;
        onInsert(writeWritingBlocks([{ nodes: [{ label: topic.trim(), depth: 0 }, ...items.map((label, index) => ({ label: label.trim() || `Branch ${index + 1}`, depth: 1 }))] }]));
    }}>
        <label>Topic<input data-autofocus value={topic} maxLength={100} placeholder="For example, Launch plan" onChange={event => setTopic(event.target.value)} /></label>
        <fieldset><legend>Branches</legend>
            {items.map((item, index) => <input key={index} value={item} maxLength={200} aria-label={`Branch ${index + 1}`} placeholder={`Branch ${index + 1}`} onChange={event => setItems(items.map((value, at) => at === index ? event.target.value : value))} />)}
            <span><button type="button" className="chat-text-button" disabled={items.length >= MAX_BRANCHES} onClick={() => setItems([...items, ''])}><Plus size={16} />Add branch</button>
                <button type="button" className="chat-text-button" disabled={items.length <= 1} onClick={() => setItems(items.slice(0, -1))}><Minus size={16} />Remove last</button></span>
        </fieldset>
        <footer><button className="dialog-primary" disabled={!topic.trim()}>{action}</button></footer>
    </form>;
}
