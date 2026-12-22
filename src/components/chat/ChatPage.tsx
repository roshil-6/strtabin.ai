import { useNavigate, useParams } from 'react-router-dom';
import { MessagesSquare } from 'lucide-react';
import ChatList from './ChatList';
import ChatThread from './ChatThread';

/** Home: every chat, group, private section and project in one list. */
export default function ChatPage() {
    const { chatId } = useParams();
    const navigate = useNavigate();
    const id = chatId && /^\d+$/.test(chatId) ? Number(chatId) : null;
    return <main className="chat-page" data-open={!!id || undefined}>
        <ChatList activeId={id} />
        {id ? <ChatThread key={id} chatId={id} /> : <section className="chat-thread chat-home">
            <MessagesSquare size={52} strokeWidth={1.3} aria-hidden="true" />
            <h2>Everything starts with a message</h2>
            <p>Open a chat to write an idea, send a voice note or share a file. Your project’s writing, flow, tasks and calendar open right beside it.</p>
            <button type="button" className="chat-text-button" onClick={() => navigate('/dashboard')}>Open the project board</button>
        </section>}
    </main>;
}
