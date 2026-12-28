// The worker is the sole writer, including when several panels are open.
const key = 'pontixRequestLog';
let queue = Promise.resolve();
function update(storage, change) {
    const next = queue.then(async () => {
        const log = (await storage.get(key))[key] || { enabled: false, entries: [] };
        if (change(log)) await storage.set({ [key]: log });
        return log;
    });
    queue = next.then(() => {}, () => {});
    return next;
}

export async function controlLog(storage, operation) {
    const log = await update(storage, state => {
        if (operation === 'clear') state.entries = [];
        else state.enabled = operation === 'start';
        state.generation = crypto.randomUUID();
        return true;
    });
    return { success: true, enabled: log.enabled, count: log.entries.length };
}

const reasons = new Set(['provider_response_error', 'provider_empty_response', 'provider_timeout',
    'timeout', 'network', 'premium_required', 'invalid_alignment', 'access_unavailable',
    'reader_alignment_limit', 'provider_network_error', 'provider_http_error', 'provider_work_unavailable']);
const actions = new Set(['readerAccess', 'basicTranslation', 'accountTranslation', 'accountPhrase',
    'readingLookup', 'readerDiscussion', 'meaningTranslation', 'articleDraft', 'phrase', 'translate']);

export async function beginLog(storage, action) {
    if (!actions.has(action)) return;
    const state = await update(storage, () => false);
    if (!state.enabled) return;
    const generation = state.generation;
    const at = Date.now();
    return (reply, trace) => update(storage, log => {
        if (!log.enabled || log.generation !== generation) return false;
        const entry = {
            at, ms: Math.max(0, Date.now() - at), action,
            outcome: !reply.success ? 'failed' : reply.result?.status === 'pending' ? 'pending' : 'ok',
        };
        if (Number.isInteger(reply.status) && reply.status >= 100 && reply.status <= 599) entry.status = reply.status;
        if (reasons.has(reply.error)) entry.reason = reply.error;
        if (typeof trace === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(trace))
            entry.requestId = trace;
        log.entries = [...log.entries.slice(-499), entry];
        return true;
    });
}
