/** Pure helpers for the chat interface: times, previews, inline formatting and slash commands. */
import type { AssistantAction } from './assistantActions.ts';
import { writingPlainText } from './writingBranches.ts';

export type MessageMeta = {
    replyToId?: number;
    fileName?: string;
    voiceSeconds?: number;
    /** The text uses the writing tools' formatting. */
    markdown?: boolean;
    canvasId?: string;
    canvasName?: string;
    highlightText?: string;
    shareId?: string;
    projectId?: number;
    projectTitle?: string;
    workspaceId?: number;
    workspaceName?: string;
    /** Written by Sasha, with the changes she suggests. Only the server can set this. */
    sasha?: { actions: AssistantAction[]; project?: string; state?: 'open' | 'applied' | 'undone' | 'dismissed'; reminded?: number[] };
};

/** "@Sasha …" anywhere in a message asks Sasha. */
export const mentionsSasha = (text: string) => /(^|[^\w@.])@sasha\b/i.test(text);
/** The "@" being typed at the end of a message, when it can still become "@Sasha". */
export const sashaMentionStart = (text: string) => { const typed = /(?:^|\s)@(\w*)$/.exec(text)?.[1]; return typed !== undefined && 'sasha'.startsWith(typed.toLowerCase()) && typed.length < 5; };

export function messageMeta(metadata: unknown): MessageMeta {
    if (!metadata) return {};
    if (typeof metadata === 'object') return metadata as MessageMeta;
    try {
        const parsed = JSON.parse(String(metadata));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch { return {}; }
}

const WRITTEN = /(^|\n)(#{1,3} |> )\S|\*\*[^\s*][^\n]*\*\*|(^|[^\w=])==\S[^\n]*==(?![\w=])|(^|\n)```|<<<SPLIT_SECTION_START>>>|\[[^\]\n]+\]\(https?:/;
/** Written with the writing tools. The marks themselves count too, so formatting shows even when the flag was not saved. */
export const isWritten = (metadata: unknown, content?: string | null) => !!messageMeta(metadata).markdown || WRITTEN.test(content || '');

/** SQLite returns "2026-01-02 03:04:05" in UTC without a zone; Postgres returns ISO. */
export function chatTime(value?: string | null): number {
    if (!value) return 0;
    const time = Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(value) ? `${value.replace(' ', 'T')}Z` : value);
    return Number.isNaN(time) ? 0 : time;
}

const dayStart = (time: number) => { const date = new Date(time); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
const daysAgo = (time: number, now: number) => Math.round((dayStart(now) - dayStart(time)) / 86_400_000);

export const clockLabel = (time: number) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function dayLabel(time: number, now = Date.now()): string {
    const days = daysAgo(time, now);
    if (days <= 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days < 7) return new Date(time).toLocaleDateString([], { weekday: 'long' });
    return new Date(time).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
}

/** The short time shown in the chat list. */
export function listTimeLabel(time: number, now = Date.now()): string {
    if (!time) return '';
    const days = daysAgo(time, now);
    if (days <= 0) return clockLabel(time);
    if (days < 7) return dayLabel(time, now);
    return new Date(time).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export const durationLabel = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** One line describing a message, for the chat list and replies. */
export function previewText(type: string | null | undefined, content: string | null | undefined, metadata: unknown): string {
    const meta = messageMeta(metadata);
    if (type === 'image') return 'Photo';
    if (type === 'file') return meta.voiceSeconds !== undefined ? `Voice message (${durationLabel(meta.voiceSeconds)})` : meta.fileName || 'Document';
    if (isWritten(metadata, content)) return writingPlainText(content || '').replace(/\s+/g, ' ').trim();
    return formatMessage(content || '').map(part => part.text).join('').replace(/\s+/g, ' ').trim();
}

export type TextPart = { kind: 'text' | 'bold' | 'italic' | 'strike' | 'code' | 'link'; text: string };
const INLINE = /(https?:\/\/[^\s<>]+)|\*([^*\n]+)\*|_([^_\n]+)_|~([^~\n]+)~|`([^`\n]+)`/g;

/** *bold*, _italic_, ~strike~, `code` and links. Marks inside words (snake_case, 2*3*4) stay as typed. */
export function formatMessage(source: string): TextPart[] {
    const parts: TextPart[] = [];
    let last = 0;
    const push = (kind: TextPart['kind'], text: string) => { if (text) parts.push({ kind, text }); };
    for (const match of source.matchAll(INLINE)) {
        const start = match.index ?? 0;
        let end = start + match[0].length;
        const link = match[1]?.replace(/[.,!?;:)\]}'"]+$/, '');
        if (link) end = start + link.length;
        else {
            const before = source[start - 1] || ' ', after = source[end] || ' ';
            if (/[\w*~`]/.test(before) || /[\w*~`]/.test(after)) continue;
            if (!match[5] && /^\s|\s$/.test(match[0].slice(1, -1))) continue;
        }
        push('text', source.slice(last, start));
        push(link ? 'link' : match[2] ? 'bold' : match[3] ? 'italic' : match[4] ? 'strike' : 'code', link || match[2] || match[3] || match[4] || match[5]);
        last = end;
    }
    push('text', source.slice(last));
    return parts;
}

export type ProjectTool = 'writing' | 'flow' | 'tasks' | 'timeline' | 'calendar' | 'timetable';
export const PROJECT_TOOLS: { id: ProjectTool; label: string }[] = [
    { id: 'writing', label: 'Writing' }, { id: 'flow', label: 'Flow' }, { id: 'tasks', label: 'Tasks' },
    { id: 'timeline', label: 'Timeline' }, { id: 'calendar', label: 'Calendar' }, { id: 'timetable', label: 'Timetable' },
];

export function toolPath(tool: ProjectTool, projectRef: string): string {
    const id = encodeURIComponent(projectRef);
    switch (tool) {
        case 'writing': return `/strategy/${id}`;
        case 'flow': return `/strategy/${id}?view=flow`;
        case 'tasks': return `/todo/${id}`;
        default: return `/${tool}/${id}`;
    }
}

export type ChatCommand =
    | { type: 'task' | 'note' | 'project'; text: string }
    | { type: 'sasha'; text: string }
    | { type: 'summary' }
    | { type: 'open'; tool: ProjectTool };

export const CHAT_COMMANDS: { name: string; hint: string; takesText: boolean }[] = [
    { name: 'summary', hint: 'Sasha summarises this chat', takesText: false },
    { name: 'remind', hint: 'Sasha sets a reminder for you', takesText: true },
    { name: 'schedule', hint: 'Sasha puts work on your calendar', takesText: true },
    { name: 'sasha', hint: 'Ask Sasha anything', takesText: true },
    { name: 'task', hint: 'Add a task to the project', takesText: true },
    { name: 'note', hint: 'Add text to the project’s writing', takesText: true },
    { name: 'project', hint: 'Start a new project in this chat', takesText: true },
    ...PROJECT_TOOLS.map(tool => ({ name: tool.id, hint: `Open ${tool.label}`, takesText: false })),
];

/** A command, a problem to show, or null when the text is an ordinary message. */
export function parseCommand(input: string): ChatCommand | { error: string } | null {
    const match = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(input.trim());
    if (!match) return null;
    const command = CHAT_COMMANDS.find(item => item.name === match[1].toLowerCase());
    if (!command) return null;
    const text = (match[2] || '').trim();
    if (command.name === 'summary') return text ? null : { type: 'summary' };
    if (!command.takesText) return text ? null : { type: 'open', tool: command.name as ProjectTool };
    if (!text) return { error: `Add some text after /${command.name}.` };
    if (command.name === 'sasha') return { type: 'sasha', text };
    if (command.name === 'remind') return { type: 'sasha', text: `remind me ${text}` };
    if (command.name === 'schedule') return { type: 'sasha', text: `schedule ${text}` };
    return { type: command.name as 'task' | 'note' | 'project', text };
}

/** Commands matching what has been typed so far ("/ta"). */
export function commandSuggestions(input: string) {
    const match = /^\/([a-z]*)$/i.exec(input);
    return match ? CHAT_COMMANDS.filter(command => command.name.startsWith(match[1].toLowerCase())) : [];
}
