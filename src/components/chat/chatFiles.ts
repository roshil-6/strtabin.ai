import { API_BASE_URL } from '../../constants';

/** Chat files need a signed-in request, so they are fetched once and kept as object URLs. */
const files = new Map<string, Promise<string>>();

export function loadChatFile(url: string, token: () => Promise<string | null>): Promise<string> {
    const cached = files.get(url);
    if (cached) return cached;
    const request = (async () => {
        if (!/^\/uploads\/chat\/[\w.-]+$/.test(url)) throw new Error('Invalid attachment.');
        const auth = await token();
        if (!auth) throw new Error('Sign in to open this file.');
        const response = await fetch(`${API_BASE_URL}${url}`, { headers: { Authorization: `Bearer ${auth}` } });
        if (!response.ok) throw new Error('This file is no longer available.');
        return URL.createObjectURL(await response.blob());
    })();
    files.set(url, request);
    request.catch(() => files.delete(url));
    return request;
}
