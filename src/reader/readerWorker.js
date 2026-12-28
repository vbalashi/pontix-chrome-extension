import { beginLog } from './readerLog.js';
import { connectManual } from './readerManual.js';
import { receiveCalibreSelection } from './calibreSelection.js';
import { boundedSelectionSnapshot } from './security.js';
import { createSelectionSourceBinding } from './sourceBinding.js';
import { isCurrentBinding, queueSelection } from './baseWorker.js';
import { runReaderCommand, validReaderMessage } from './readerService.js';

// Separate manual capabilities from ordinary one-response commands and page events.
chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'pontix-manual-v1') return connectManual(chrome, port);
    if (port.name === 'pontix-calibre-selection') {
        port.onMessage.addListener(function once(message) {
            port.onMessage.removeListener(once);
            queueSelection(() => receiveCalibreSelection(chrome, port.sender, message))
                .catch(() => {})
                .finally(() => port.disconnect());
        });
        return;
    }
    if (port.name !== 'pontix-reader-v1') return;
    let handled = false;
    port.onMessage.addListener(async (m) => {
        if (handled) return;
        handled = true;
        let finishLog, trace;
        let reply = { success: false, error: 'invalid_command' };
        try {
            if (validReaderMessage(m, port.sender, chrome.runtime.id)) {
                finishLog = await beginLog(chrome.storage.local, m.action).catch(() => undefined);
                reply = await runReaderCommand(
                    {
                        storage: chrome.storage.local,
                        isCurrentBinding,
                        fetchImpl: (url, init) =>
                            fetch(url, {
                                signal: AbortSignal.timeout(['accountPhrase', 'accountTranslation', 'readerDiscussion'].includes(m.action) ? 50000 : 24000),
                                ...init,
                                redirect: 'error',
                            }).then(response => {
                                if (finishLog) trace = response.headers?.get?.('X-Translation-Id') || trace;
                                return response;
                            }),
                    },
                    m,
                );
            }
        } catch (error) {
            reply = { success: false, error: error?.name === 'TimeoutError' ? 'timeout' : 'network' };
        }
        if (finishLog) await finishLog(reply, trace).catch(() => {});
        try {
            port.postMessage(reply);
        } catch {
            /* panel closed */
        }
    });
});

// A browser-supplied selection may come from an inaccessible frame. Bind it
// as an explicit text excerpt, never as if the top page contained that text.
function selectionTitle(locale) {
    if (locale === 'nl') return 'Uitleg in Pontix';
    if (locale === 'en') return 'Explain in Pontix';
    return 'Разобрать в Pontix';
}
chrome.runtime.onInstalled.addListener(async () => {
    const { readingHome } = await chrome.storage.local.get('readingHome');
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
            id: 'pontix-read',
            title: selectionTitle(readingHome?.locale),
            contexts: ['selection'],
            documentUrlPatterns: ['https://*/*', 'http://*/*'],
        });
    });
});
chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes.readingHome;
    if (area !== 'local' || change?.oldValue?.locale === change?.newValue?.locale) return;
    chrome.contextMenus.update('pontix-read', { title: selectionTitle(change.newValue?.locale) })
        .catch(() => {});
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== 'pontix-read' || info.editable || !info.selectionText || !tab?.active) return;
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    queueSelection(async () => {
        const raw = info.selectionText.trim();
        const tooLong = raw.length > 2000 || raw.split(/\s+/).length > 25;
        const snapshot = boundedSelectionSnapshot(
            { selectedText: tooLong ? '' : raw, error: tooLong ? 'Selection too long' : '' },
            { tab: { id: tab.id }, frameId: 0 },
        );
        snapshot.explicitExcerpt = true;
        const owner = await chrome.tabs
            .sendMessage(tab.id, { action: 'readerDocument' }, { frameId: 0 })
            .catch(() => null);
        if (owner?.navigationId && !tooLong) {
            const binding = createSelectionSourceBinding({
                forceTextDocument: true,
                selectedText: snapshot.selectedText,
                containerText: snapshot.selectedText,
                navigationId: owner.navigationId,
                tabId: tab.id,
                frameId: 0,
            });
            if (binding.ok) snapshot.sourceBinding = binding.binding;
        }
        await chrome.storage.session.set({ sidePanel_textSelected: snapshot });
    }).catch(() => {});
});
