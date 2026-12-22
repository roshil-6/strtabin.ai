import { FolderOpen, Sparkles, StickyNote, Users } from 'lucide-react';

const TONES = 6;
const toneOf = (name: string) => [...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7) % TONES;

/** Initials for people; an icon for groups, private sections, projects and Sasha. */
export default function ChatAvatar({ name, kind = 'person', size = 48 }: { name: string; kind?: 'person' | 'group' | 'section' | 'project' | 'sasha'; size?: number }) {
    const icon = size * 0.46;
    return <span className="chat-avatar" data-tone={kind === 'sasha' ? 'sasha' : toneOf(name)} style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden="true">
        {kind === 'group' ? <Users size={icon} /> : kind === 'section' ? <StickyNote size={icon} /> : kind === 'project' ? <FolderOpen size={icon} />
            : kind === 'sasha' ? <Sparkles size={icon} /> : name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?'}
    </span>;
}
