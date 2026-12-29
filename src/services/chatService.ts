import type { AssistantAction } from '../lib/assistantActions';
import type { WritingPage } from '../lib/writingPages';
/**
 * Chat API client
 */

import { API_BASE_URL } from '../constants';

async function fetchWithAuth(path: string, options: RequestInit = {}, token: string | null) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed: ${res.status}`), { code: data.code });
  return data;
}

export type ChatUser = { id: number; username: string | null; email: string | null; avatar_url?: string | null; bio?: string | null; last_read_at?: string | null };
export type ChatProject = { ref: string; title: string; addedBy: number | null };
export type Message = {
  id: number;
  chat_id: number;
  sender_id: number;
  content: string;
  type: string;
  sender_username: string | null;
  created_at: string;
  reply_to_id?: number | null;
  metadata?: string | {
    canvasId?: string;
    canvasName?: string;
    highlightText?: string;
    projectId?: number;
    projectTitle?: string;
    workspaceId?: number;
    workspaceName?: string;
    fileName?: string;
    shareId?: string;
  };
};
export type Chat = {
  id: number;
  type: string;
  name: string | null;
  updated_at: string;
  last_message: string | null;
  last_message_at: string | null;
  last_message_type?: string | null;
  last_message_metadata?: string | null;
  last_message_sender_id?: number | null;
  projects?: ChatProject[];
  otherUser?: ChatUser | null;
  participants?: ChatUser[];
  unread?: number;
  /** True for groups, also while the only member waits for others to join. */
  shared?: boolean;
};

/** Roles, waiting invitations and the plan for a group's shared projects. */
export type ChatPeople = {
  admin: boolean;
  ownerId: number;
  admins: number[];
  invitations: { id: number; invitee_email: string | null; invitee_username: string | null }[];
  inviteCode: string | null;
  plan: { pro: boolean; trial: boolean; trialEndsAt?: string | null; expired?: boolean } | null;
};

export const chatService = {
  getChatableUsers(token: string | null) {
    return fetchWithAuth('/api/users/chatable', {}, token);
  },

  discoverUsers(q: string, token: string | null) {
    return fetchWithAuth(`/api/users/discover?q=${encodeURIComponent(q)}`, {}, token);
  },

  searchUsers(q: string, token: string | null) {
    return fetchWithAuth(`/api/users/search?q=${encodeURIComponent(q)}`, {}, token);
  },

  getChats(token: string | null) {
    return fetchWithAuth('/api/chats', {}, token);
  },

  createDirectChat(userId: number, token: string | null) {
    return fetchWithAuth('/api/chats/direct', { method: 'POST', body: JSON.stringify({ userId }) }, token);
  },

  getChat(chatId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}`, {}, token);
  },

  getMessages(chatId: number, token: string | null, beforeId?: number) {
    const q = beforeId ? `?before=${beforeId}` : '';
    return fetchWithAuth(`/api/chats/${chatId}/messages${q}`, {}, token);
  },

  async uploadFile(file: File, token: string | null) {
    const formData = new FormData();
    formData.append('file', file);
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${API_BASE_URL}/api/chat/upload`, {
      method: 'POST',
      headers,
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    return data as { url: string; filename: string };
  },

  sendMessage(
    chatId: number,
    content: string,
    token: string | null,
    opts?: {
      replyToId?: number;
      canvasId?: string;
      canvasName?: string;
      shareId?: string;
      highlightText?: string;
      type?: 'text' | 'image' | 'file';
      fileUrl?: string;
      fileName?: string;
      voiceSeconds?: number;
      markdown?: boolean;
      projectId?: number;
      projectTitle?: string;
      workspaceId?: number;
      workspaceName?: string;
    }
  ) {
    const body = { content, ...opts };
    return fetchWithAuth(
      `/api/chats/${chatId}/messages`,
      { method: 'POST', body: JSON.stringify(body) },
      token
    );
  },

  /** A private section for yourself, or a group when memberIds are given. */
  createSection(data: { name: string; memberIds?: number[]; projectRef?: string; projectTitle?: string; group?: boolean }, token: string | null) {
    return fetchWithAuth('/api/chats/section', { method: 'POST', body: JSON.stringify(data) }, token) as Promise<{ chat: Chat; chatId: number }>;
  },

  renameChat(chatId: number, name: string, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}`, { method: 'PATCH', body: JSON.stringify({ name }) }, token) as Promise<{ chat: Chat }>;
  },

  addMembers(chatId: number, memberIds: number[], token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/members`, { method: 'POST', body: JSON.stringify({ memberIds }) }, token) as Promise<{ chat: Chat }>;
  },

  getPeople(chatId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/people`, {}, token) as Promise<ChatPeople>;
  },

  /** The place this chat's shared projects are created in. */
  getSpace(chatId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/space`, { method: 'POST' }, token) as Promise<{ workspaceId: number }>;
  },

  invite(chatId: number, email: string, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/invite`, { method: 'POST', body: JSON.stringify({ email }) }, token);
  },

  cancelInvitation(chatId: number, invitationId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/invitations/${invitationId}`, { method: 'DELETE' }, token);
  },

  getInviteCode(chatId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/invite-link`, { method: 'POST' }, token) as Promise<{ code: string }>;
  },

  previewInvite(code: string, token: string | null) {
    return fetchWithAuth(`/api/chat-invites/${encodeURIComponent(code)}`, {}, token) as Promise<{ name: string; people: number }>;
  },

  joinByCode(code: string, token: string | null) {
    return fetchWithAuth(`/api/chat-invites/${encodeURIComponent(code)}/join`, { method: 'POST' }, token) as Promise<{ chat: Chat; chatId: number }>;
  },

  setAdmin(chatId: number, userId: number, admin: boolean, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/members/${userId}`, { method: 'PATCH', body: JSON.stringify({ admin }) }, token);
  },

  removeMember(chatId: number, userId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/members/${userId}`, { method: 'DELETE' }, token) as Promise<{ chat: Chat }>;
  },

  leaveChat(chatId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/members/me`, { method: 'DELETE' }, token);
  },

  linkProject(chatId: number, ref: string, title: string, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/projects`, { method: 'POST', body: JSON.stringify({ ref, title }) }, token) as Promise<{ chat: Chat }>;
  },

  unlinkProject(chatId: number, ref: string, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/projects/${encodeURIComponent(ref)}`, { method: 'DELETE' }, token) as Promise<{ chat: Chat }>;
  },

  deleteMessage(chatId: number, messageId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/messages/${messageId}`, { method: 'DELETE' }, token);
  },

  /** Ask Sasha about your own message, for everyone in the chat, or privately with `ask`. */
  askSasha(chatId: number, data: { messageId?: number; ask?: string; unread?: number; context: string; projectRef: string; timezone: string }, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/sasha`, { method: 'POST', body: JSON.stringify(data), signal: AbortSignal.timeout(100_000) }, token) as Promise<{ message?: Message; reply?: string; actions?: AssistantAction[]; views?: AssistantAction[]; remaining?: number }>;
  },

  markSasha(chatId: number, messageId: number, state: 'applied' | 'open' | 'undone' | 'dismissed' | 'reminded', token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/messages/${messageId}/sasha`, { method: 'PATCH', body: JSON.stringify({ state }) }, token) as Promise<{ message: Message }>;
  },

  markRead(chatId: number, token: string | null) {
    return fetchWithAuth(`/api/chats/${chatId}/read`, { method: 'POST' }, token);
  },

  async shareCanvas(data: { name: string; nodes: unknown[]; edges: unknown[]; writingContent?: string; writingPages?: WritingPage[] }, token: string | null) {
    const res = await fetchWithAuth('/api/canvas/share', {
      method: 'POST',
      body: JSON.stringify(data),
    }, token);
    return res as { shareId: string; name: string | null };
  },

  async getSharedCanvas(shareId: string) {
    const url = `${API_BASE_URL}/api/canvas/shared/${shareId}`;
    const delays = [0, 2000, 5000];
    let res: Response | null = null;
    for (let i = 0; i < delays.length; i++) {
      if (delays[i] > 0) await new Promise((r) => setTimeout(r, delays[i]));
      res = await fetch(url);
      if (res.status !== 503 || i === delays.length - 1) break;
    }
    const data = await res!.json().catch(() => ({}));
    if (!res!.ok) {
      const msg = res!.status === 503 ? 'Server is waking up. Please try again in a moment.' : (data.error || 'Failed to load shared canvas');
      throw new Error(msg);
    }
    return data as { shareId: string; name: string | null; nodes: unknown[]; edges: unknown[]; writingContent?: string; writingPages?: WritingPage[] };
  },
};

