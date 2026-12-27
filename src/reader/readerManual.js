import { PONTIX_2000NL_SESSION_KEY } from './platformClient.js';
import { validUuid, PONTIX_SELECTION_TTL_MS } from './security.js';
import { validArticleDraft } from './readerArticles.js';
import { runReaderCommand, validReaderMessage } from './readerService.js';

const fail = (error = 'invalid_command') => ({ success: false, error });
const bounded = (s, limit) => typeof s === 'string' && !!s.trim() && s.length <= limit;
const only = (m, keys) =>
    Object.keys(m).every((key) => ['version', 'action', 'ownerId', ...keys].includes(key));
const clean = (text) => text.replace(/^[\s«“”"‘’(]+|[\s»“”"‘’).,;:!?]+$/gu, '');

function validPanel(sender, id) {
    return (
        id &&
        sender?.id === id &&
        !sender.tab &&
        !(sender.frameId > 0) &&
        (sender.documentId === undefined || bounded(sender.documentId, 128)) &&
        sender.url === 'chrome-extension://' + id + '/html/sidebar.html'
    );
}

// A manual capability is private to the worker and this live side panel.
// It has no document provenance and can never be sent as a page binding.
export function connectManual(browser, port, fetchImpl = fetch, now = Date.now) {
    const { sender } = port;
    const id = browser.runtime.id;
    if (!validPanel(sender, id)) {
        port.disconnect();
        return;
    }
    // Some native side panels omit sender.documentId and expose windowId = -1.
    // The port is private to the initiating document and dies with it. Require
    // an original live side-panel context too, pinning its exact ID when known.
    const originals = browser.runtime
        .getContexts({
            contextTypes: ['SIDE_PANEL'],
            documentUrls: [sender.url],
            ...(sender.documentId && { documentIds: [sender.documentId] }),
        })
        .then((contexts) => {
            const matches = contexts.filter(
                (c) =>
                    c.contextType === 'SIDE_PANEL' &&
                    c.documentUrl === sender.url &&
                    bounded(c.documentId, 128) &&
                    (!sender.documentId || c.documentId === sender.documentId),
            );
            return matches.map((c) => c.documentId);
        })
        .catch(() => null);
    const capability = Symbol('manual input');
    const storage = browser.storage.local;
    const expires = now() + PONTIX_SELECTION_TTL_MS;
    const controller = new AbortController();
    const issued = new Map();
    let closed = false,
        busy = false,
        empty = false,
        last = 0;
    let input, draft;
    const timer = setTimeout(close, PONTIX_SELECTION_TTL_MS);
    function reset() {
        draft = undefined;
        empty = false;
        issued.clear();
    }
    function close() {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        controller.abort();
        reset();
        input = undefined;
        browser.storage.onChanged.removeListener(changed);
        port.disconnect();
    }
    function changed(changes, area) {
        const change = changes[PONTIX_2000NL_SESSION_KEY];
        if (area === 'local' && input && change && change.newValue?.user?.id !== input.ownerId) close();
    }
    async function current(binding) {
        if (binding !== capability || closed || !input || now() >= expires) return false;
        const documentIds = await originals;
        if (!documentIds?.length) return false;
        const [sessions, contexts] = await Promise.all([
            storage.get(PONTIX_2000NL_SESSION_KEY),
            browser.runtime.getContexts({ contextTypes: ['SIDE_PANEL'], documentIds }),
        ]);
        return (
            !closed &&
            now() < expires &&
            sessions[PONTIX_2000NL_SESSION_KEY]?.user?.id === input.ownerId &&
            contexts.some(
                (c) =>
                    c.contextType === 'SIDE_PANEL' &&
                    documentIds.includes(c.documentId) &&
                    c.documentUrl === sender.url,
            )
        );
    }
    const params = {
        storage,
        requiredBinding: capability,
        isCurrentBinding: current,
        fetchImpl: (url, init) =>
            fetchImpl(url, {
                ...init,
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(24000)]),
            }),
    };

    function allow(m) {
        if (closed || now() >= expires || m.version !== 1 || typeof m.action !== 'string') return false;
        if (input && m.ownerId !== input.ownerId) return false;
        if (m.action === 'readingLookup') {
            if (
                !validReaderMessage(m, sender, id) ||
                !m.target ||
                ['auto', 'und'].includes(m.languageCode) ||
                m.context.length > 2000 ||
                m.context.trim().split(/\s+/gu).length > 25 ||
                clean(m.context) !== m.text
            )
                return false;
            if (!input) input = m;
            return (
                m.languageCode === input.languageCode &&
                m.target === input.target &&
                m.context === input.context
            );
        }
        if (!input) return false;
        if (m.action === 'meaningTranslation')
            return validReaderMessage(m, sender, id) && issued.has(m.entryId) && m.target === input.target;
        if (m.languageCode !== input.languageCode || !bounded(m.headword, 300)) return false;
        if (m.action === 'add')
            return (
                only(m, ['languageCode', 'entryId', 'headword', 'learn']) &&
                m.learn === false &&
                validUuid(m.entryId) &&
                issued.get(m.entryId) === m.headword
            );
        if (m.headword !== input.text || !empty) return false;
        if (m.action === 'articleDraft')
            return (
                only(m, ['languageCode', 'target', 'context', 'headword']) &&
                m.context === input.context &&
                m.target === input.target
            );
        return (
            m.action === 'generated' &&
            only(m, ['languageCode', 'headword', 'draft']) &&
            !!draft &&
            validArticleDraft(m.draft) &&
            JSON.stringify(m.draft) === JSON.stringify(draft)
        );
    }

    async function dispatch(m) {
        if (busy) return fail('busy');
        if (!allow(m)) return fail(closed || now() >= expires ? 'manual_expired' : 'invalid_command');
        const exclusive = m.action !== 'meaningTranslation';
        if (exclusive) busy = true;
        try {
            if (!(await current(capability))) return fail('manual_expired');
            if (m.action === 'readingLookup') reset();
            if (m.action === 'articleDraft') draft = undefined;
            const command = { ...m, sourceBinding: capability };
            if (m.action === 'generated') command.draft = draft;
            const reply = await runReaderCommand(params, command);
            if (!(await current(capability))) return fail('manual_expired');
            if (m.action === 'readingLookup' && reply.success) {
                const { items, incomplete } = reply.result;
                empty = !incomplete && !items.some((i) => ['exact', 'inflection'].includes(i.matchRelation));
                for (const item of items) {
                    if (
                        item.canCollect &&
                        validUuid(item.entryId) &&
                        item.languageCode === m.languageCode &&
                        item.ownerId === m.ownerId &&
                        item.matchRelation === 'exact'
                    )
                        issued.set(item.entryId, item.headword);
                }
            } else if (m.action === 'articleDraft' && reply.success) {
                draft = reply.result.draft;
            } else if (m.action === 'generated') {
                // Invalidate even after an uncertain result. A new search is
                // safer than replaying a creation whose response was lost.
                reset();
                if (reply.error === 'created_not_collected' && validUuid(reply.entryId))
                    issued.set(reply.entryId, m.headword);
            }
            return reply;
        } catch {
            if (m.action === 'generated') reset();
            return fail('network');
        } finally {
            if (exclusive) busy = false;
        }
    }
    browser.storage.onChanged.addListener(changed);
    port.onDisconnect.addListener(close);
    port.onMessage.addListener(async (packet) => {
        if (!Number.isSafeInteger(packet?.requestId) || packet.requestId <= last) return close();
        const { requestId, ...m } = packet;
        last = requestId;
        const reply = await dispatch(m);
        if (!closed) {
            try {
                port.postMessage({ requestId, reply });
            } catch {
                close();
            }
        }
        if (reply.error === 'manual_expired' || reply.error === '2000nl_session_changed') close();
    });
}
