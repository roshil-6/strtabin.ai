import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Bell, Check, Loader2, Sparkles, Undo2, X } from 'lucide-react';
import { describeAction, type AssistantAction } from '../../lib/assistantActions';
import { messageMeta } from '../../lib/chatFormat';
import { sashaBridge } from '../../lib/sashaBridge';
import type { Message } from '../../services/chatService';
import { canUndoPlan, messagePlanId, useChatSasha } from '../../store/useChatSasha';
import { personName, useChats } from '../../store/useChats';
import useStore from '../../store/useStore';
import RichMessage from './RichMessage';

const act = (work: Promise<void>) => { void work.catch(cause => toast.error(cause instanceof Error ? cause.message : 'That did not work. Try again.')); };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const NAMED: Record<string, string> = { complete_task: 'Complete', reopen_task: 'Reopen', delete_task: 'Delete', edit_task: 'Rename' };

function Steps({ actions, projectRef, done }: { actions: AssistantAction[]; projectRef: string; done: boolean }) {
    const todos = useStore(state => state.canvases[projectRef]?.todos);
    return <ul>{actions.map((action, index) => {
        const task = NAMED[action.type] && todos?.find(item => item.id === action.taskId)?.text;
        const when = action.date && ['add_reminder', 'add_event'].includes(action.type) ? new Date(`${action.date}T${action.time || '00:00'}`).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
        return <li key={index} data-done={done || undefined}>{done ? <Check size={15} /> : action.type === 'add_reminder' ? <Bell size={15} /> : <Sparkles size={15} />}
            <span>{when ? <>{action.type === 'add_reminder' ? 'Remind' : 'Schedule'}: {action.text}<small>{when}{action.repeat && action.repeat !== 'once' ? `, ${action.repeat}` : ''}</small></>
                : task ? `${NAMED[action.type]} “${task}”${action.type === 'edit_task' ? ` to “${action.text}”` : ''}` : capital(describeAction(action))}</span></li>;
    })}</ul>;
}

/** The changes Sasha suggests in a chat message, and what happened to them. */
export function MessagePlan({ message }: { message: Message }) {
    const { working, applyMessage, undoMessage, dismissMessage, saveReminders } = useChatSasha();
    const me = useChats(state => state.me);
    const chat = useChats(state => state.chats.find(item => item.id === message.chat_id));
    const plan = messageMeta(message.metadata).sasha;
    if (!plan?.actions.length) return null;
    const id = messagePlanId(message.id), busy = working === id, state = plan.state || 'open';
    const mine = message.sender_id === me;
    const asker = mine ? 'you' : personName(chat?.participants?.find(person => person.id === message.sender_id));
    const reminders = plan.actions.filter(action => action.type === 'add_reminder');
    const saved = !!me && !!plan.reminded?.includes(me);
    const spin = busy && <Loader2 size={15} className="animate-spin" />;
    return <div className="chat-plan">
        <Steps actions={plan.actions} projectRef={plan.project || ''} done={state === 'applied'} />
        <div className="chat-plan-foot">
            {mine && state === 'open' && <><button type="button" className="chat-plan-main" disabled={!!working} onClick={() => act(applyMessage(message.chat_id, message))}>{spin || <Check size={15} />}Apply</button>
                <button type="button" disabled={!!working} onClick={() => act(dismissMessage(message.chat_id, message))}><X size={15} />Dismiss</button></>}
            {!mine && state === 'open' && reminders.length < plan.actions.length && <small>{asker} can apply this.</small>}
            {state === 'applied' && <small>{mine ? 'Done' : `Applied by ${asker}`}</small>}
            {state === 'undone' && <small>Undone</small>}{state === 'dismissed' && <small>Dismissed</small>}
            {mine && state === 'applied' && canUndoPlan(id) && <button type="button" disabled={!!working} onClick={() => act(undoMessage(message.chat_id, message))}>{spin || <Undo2 size={15} />}Undo</button>}
            {!mine && !!reminders.length && (saved ? <small>Reminder saved for you</small> : <button type="button" disabled={!!working} onClick={() => act(saveReminders(message.chat_id, message))}>{spin || <Bell size={15} />}Remind me too</button>)}
            {!!reminders.length && (mine ? state === 'applied' : saved) && <button type="button" onClick={() => sashaBridge.current?.openReminders()}><Bell size={15} />See reminders</button>}
        </div>
    </div>;
}

/** Sasha's private answer, a problem, or nothing. */
export function SashaPrivate({ chatId }: { chatId: number }) {
    const navigate = useNavigate();
    const { answers, problems, working, ask, clear, applyAnswer, undoAnswer } = useChatSasha();
    const answer = answers[chatId], problem = problems[chatId];
    if (problem) return <div className="chat-line" data-first><div className="chat-bubble chat-sasha" role="alert"><span className="chat-sender"><Sparkles size={14} />Sasha</span><p className="chat-problem">{problem.text}</p>
        <div className="chat-plan-foot">{problem.upgrade ? <button type="button" className="chat-plan-main" onClick={() => navigate('/billing')}>See Pro</button> : <button type="button" className="chat-plan-main" onClick={() => void ask(chatId, problem.question)}>Try again</button>}
            <button type="button" onClick={() => clear(chatId)}><X size={15} />Close</button></div></div></div>;
    if (!answer) return null;
    const busy = working === answer.id && <Loader2 size={15} className="animate-spin" />;
    return <div className="chat-line" data-first data-new><div className="chat-bubble chat-sasha chat-private"><span className="chat-sender"><Sparkles size={14} />Sasha<small>Only you can see this</small></span>
        <RichMessage value={answer.reply} />
        {!!answer.actions.length && <div className="chat-plan"><Steps actions={answer.actions} projectRef={answer.projectRef} done={answer.state === 'applied'} /></div>}
        <div className="chat-plan-foot">
            {!!answer.actions.length && answer.state === 'open' && <button type="button" className="chat-plan-main" disabled={!!working} onClick={() => act(applyAnswer(chatId))}>{busy || <Check size={15} />}Apply</button>}
            {answer.state === 'applied' && canUndoPlan(answer.id) && <button type="button" disabled={!!working} onClick={() => act(undoAnswer(chatId))}>{busy || <Undo2 size={15} />}Undo</button>}
            {answer.state === 'undone' && <small>Undone</small>}
            <button type="button" onClick={() => clear(chatId)}><X size={15} />Close</button>
        </div></div></div>;
}
