import { qGet } from '../db/driver.js';
import { getClerkUserCached } from './clerkUserCache.js';

/**
 * Free accounts can try every Pro feature with a small allowance:
 * - Sasha: a few lifetime chat and voice credits (see SASHA_TRIAL in sashaAccess.js).
 * - Groups: chatting is free. One shared project in one group, fully editable for 24 hours after it is created.
 * Groups started by a Pro account have no limits, for every member.
 */
export const TEAM_TRIAL = { hours: 24, projects: 1 };

/** Pro = an active paid subscription, or a grant in Clerk publicMetadata (server/dashboard only, never user-writable). */
export async function isUserPro(userId, { clerkUser, clerk } = {}) {
    const paid = await qGet("SELECT paid_until FROM billing_subscriptions WHERE user_id = ? AND mode = 'live'", [userId]);
    if (Number(paid?.paid_until || 0) * 1000 > Date.now()) return true;
    let user = clerkUser;
    if (!user && clerk?.users?.getUser) {
        const row = await qGet('SELECT clerk_user_id FROM users WHERE id = ?', [userId]);
        if (row?.clerk_user_id) user = await getClerkUserCached(clerk, row.clerk_user_id).catch(() => null);
    }
    return user?.publicMetadata?.sashaPro === true;
}

/** SQLite returns "YYYY-MM-DD HH:MM:SS" in UTC; Postgres returns a Date. */
export function dbTimeMs(value) {
    if (value instanceof Date) return value.getTime();
    if (typeof value !== 'string' || !value) return Date.now();
    const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value.replace(' ', 'T')}Z`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : Date.now();
}

/** The plan a group's shared projects run on, set by the person who started the group. The trial starts with the first shared project. */
export async function teamPlan(ws, req = {}) {
    if (!ws || ws.type !== 'team') return { pro: true, trial: false };
    const ownerIsViewer = ws.owner_id === req.userId;
    const pro = await isUserPro(ws.owner_id, { clerkUser: ownerIsViewer ? req.clerkUser : undefined, clerk: req.app?.locals?.clerk });
    if (pro) return { pro: true, trial: false };
    const started = (await qGet('SELECT trial_started_at FROM chat_spaces WHERE workspace_id = ?', [ws.id]))?.trial_started_at;
    const endsAt = started ? dbTimeMs(started) + TEAM_TRIAL.hours * 3600_000 : null;
    return { pro: false, trial: true, trialEndsAt: endsAt && new Date(endsAt).toISOString(), expired: !!endsAt && Date.now() >= endsAt, projectLimit: TEAM_TRIAL.projects, ownerIsViewer };
}

/** One trial per person, so starting another group does not restart it. */
export async function trialUsedElsewhere(ws) {
    return !!(await qGet(`SELECT 1 AS used FROM chat_spaces s JOIN workspaces w ON w.id = s.workspace_id
        WHERE w.owner_id = ? AND w.id <> ? AND s.trial_started_at IS NOT NULL LIMIT 1`, [ws.owner_id, ws.id]));
}

export const TEAM_TRIAL_ENDED = {
    error: "The free 24-hour trial for this group's shared projects has ended. Everything stays visible and you can keep chatting. The person who started the group can upgrade to Pro to keep editing together.",
    code: 'TEAM_TRIAL_ENDED',
};
