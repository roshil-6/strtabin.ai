-- Social + Team Workspace System — Database Schema
-- Designed for SQLite; compatible with PostgreSQL (use SERIAL instead of INTEGER PRIMARY KEY AUTOINCREMENT)

-- Users: synced from Clerk; clerk_user_id is the source of truth
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clerk_user_id TEXT UNIQUE NOT NULL,
    username TEXT UNIQUE,
    email TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_clerk ON users(clerk_user_id);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

-- Profiles: extended user info (bio, etc.)
CREATE TABLE IF NOT EXISTS profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    bio TEXT,
    avatar_url TEXT,
    display_name TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_profiles_user ON profiles(user_id);

-- Profile photos: small square pictures kept in the database, so a redeploy never loses them
CREATE TABLE IF NOT EXISTS profile_photos (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    photo_key TEXT UNIQUE NOT NULL,
    mime TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT DEFAULT (datetime('now'))
);

-- Workspaces: individual or team
CREATE TABLE IF NOT EXISTS workspaces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('individual', 'team')),
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_workspaces_owner ON workspaces(owner_id);
CREATE INDEX IF NOT EXISTS idx_workspaces_visibility ON workspaces(visibility);

-- Workspace members (for team workspaces)
CREATE TABLE IF NOT EXISTS workspace_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    joined_at TEXT DEFAULT (datetime('now')),
    UNIQUE(workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_wm_workspace ON workspace_members(workspace_id);
CREATE INDEX IF NOT EXISTS idx_wm_user ON workspace_members(user_id);

-- Member daily tasks: assigned by admins, visible to assignee
CREATE TABLE IF NOT EXISTS member_daily_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_text TEXT NOT NULL,
    task_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
    assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mdt_workspace_user_date ON member_daily_tasks(workspace_id, user_id, task_date);

-- Invitations: pending invites to workspaces
CREATE TABLE IF NOT EXISTS invitations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    inviter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    invitee_email TEXT,
    invitee_email_normalized TEXT,
    invitee_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
    token TEXT UNIQUE,
    created_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_invitations_workspace ON invitations(workspace_id);
CREATE INDEX IF NOT EXISTS idx_invitations_workspace_status ON invitations(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_invitations_invitee ON invitations(invitee_email_normalized, status);
CREATE INDEX IF NOT EXISTS idx_invitations_invitee_user ON invitations(invitee_user_id);

-- Projects: within workspaces
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    type TEXT NOT NULL DEFAULT 'strategy' CHECK (type IN ('strategy', 'code', 'notes')),
    title TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea', 'planning', 'executing', 'completed')),
    canvas_id TEXT,
    assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_workspace ON projects(workspace_id);
CREATE INDEX IF NOT EXISTS idx_projects_workspace_updated ON projects(workspace_id, updated_at DESC);

-- Project canvases: team workspace canvas persistence (nodes, edges, writingContent)
CREATE TABLE IF NOT EXISTS project_canvases (
    project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_project_canvases_project ON project_canvases(project_id);

-- Execution tracking: for streaks and progress scoring
CREATE TABLE IF NOT EXISTS execution_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    score INTEGER DEFAULT 0,
    metadata TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_execution_user_date ON execution_logs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_execution_project ON execution_logs(project_id);

-- Activity logs: for feed and workspace activity
CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id TEXT,
    metadata TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_activity_workspace ON activity_logs(workspace_id);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_workspace_created ON activity_logs(workspace_id, created_at DESC);

-- Notifications: for invites, mentions, etc.
CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT,
    body TEXT,
    link TEXT,
    read_at TEXT,
    metadata TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, read_at);

-- Chats: direct (1:1) or group
CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL DEFAULT 'direct' CHECK (type IN ('direct', 'group')),
    name TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chats_updated ON chats(updated_at DESC);

-- Chat participants
CREATE TABLE IF NOT EXISTS chat_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_at TEXT,
    joined_at TEXT DEFAULT (datetime('now')),
    UNIQUE(chat_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_cp_chat ON chat_participants(chat_id);
CREATE INDEX IF NOT EXISTS idx_cp_user ON chat_participants(user_id);

-- Messages
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'image', 'file')),
    metadata TEXT,
    reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id);
CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);

-- Projects connected to a chat. project_ref is the client project id (proj_12 on the server, a local id for personal projects).
CREATE TABLE IF NOT EXISTS chat_projects (
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    project_ref TEXT NOT NULL,
    title TEXT NOT NULL,
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT DEFAULT (datetime('now')),
    PRIMARY KEY (chat_id, project_ref)
);
CREATE INDEX IF NOT EXISTS idx_chat_projects_ref ON chat_projects(project_ref);

-- The team workspace behind a group chat: its shared projects, roles and invitations. chat_id is null once the chat is deleted.
CREATE TABLE IF NOT EXISTS chat_spaces (
    workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    chat_id INTEGER UNIQUE REFERENCES chats(id) ON DELETE SET NULL,
    invite_code TEXT UNIQUE,
    trial_started_at TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

-- Shared canvases: for chat sharing (canvas data stored server-side so recipients can view)
CREATE TABLE IF NOT EXISTS shared_canvases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    share_id TEXT UNIQUE NOT NULL,
    name TEXT,
    data TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_shared_canvases_share_id ON shared_canvases(share_id);

-- Razorpay test subscriptions. Live charging is deliberately disabled during integration.
CREATE TABLE IF NOT EXISTS billing_subscriptions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL DEFAULT 'test',
    provider_id TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'none',
    paid_until BIGINT NOT NULL DEFAULT 0,
    paid_count INTEGER NOT NULL DEFAULT 0,
    cancel_scheduled INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, mode)
);

-- Durable personal reminders and private browser push subscriptions.
CREATE TABLE IF NOT EXISTS assistant_reminders (
 id TEXT PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 project_id TEXT NOT NULL DEFAULT '',
 start_date TEXT NOT NULL,
 local_time TEXT NOT NULL,
 timezone TEXT NOT NULL,
 repeat_kind TEXT NOT NULL,
 due_at BIGINT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1,
 lease_until BIGINT NOT NULL DEFAULT 0,
 retry_at BIGINT NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0,
 revision INTEGER NOT NULL DEFAULT 0,
 last_delivery BIGINT NOT NULL DEFAULT 0,
 last_error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_assistant_reminders_due ON assistant_reminders(enabled, due_at);
CREATE TABLE IF NOT EXISTS assistant_push_subscriptions (
 endpoint_hash TEXT PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 subscription_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assistant_push_user ON assistant_push_subscriptions(user_id);

-- Hosted Sasha quota reservations persist across server restarts.
CREATE TABLE IF NOT EXISTS assistant_usage (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day_key TEXT NOT NULL,
 kind TEXT NOT NULL,
 used INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (user_id, day_key, kind)
);

-- Private personal workspace snapshot, isolated by authenticated internal user ID.
CREATE TABLE IF NOT EXISTS personal_workspaces (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 0,
    snapshot TEXT NOT NULL
);

-- Reports saved from AI assistants (MCP) for personal projects, waiting for the web app to file them.
CREATE TABLE IF NOT EXISTS mcp_report_inbox (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    canvas_id TEXT NOT NULL,
    report TEXT NOT NULL,
    created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_report_inbox_user ON mcp_report_inbox(user_id, canvas_id);
