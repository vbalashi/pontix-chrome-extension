import { boundedSelectionSnapshot } from './security.js';
import { createSelectionSourceBinding } from './sourceBinding.js';

const fields = ['version', 'navigationId', 'tooLong', 'selectedText', 'sentence', 'start', 'languageCode'];
export function validCalibreSelection(sender, id, m) {
    if (
        !id ||
        sender?.id !== id ||
        !sender.tab?.active ||
        !Number.isInteger(sender.tab.id) ||
        !Number.isInteger(sender.frameId) ||
        sender.frameId <= 0 ||
        !sender.documentId ||
        sender.url !== 'about:srcdoc' ||
        sender.origin !== 'null' ||
        m?.version !== 1 ||
        Object.keys(m).some((k) => !fields.includes(k)) ||
        typeof m.navigationId !== 'string' ||
        !/^[a-f0-9]{32}$/.test(m.navigationId) ||
        typeof m.languageCode !== 'string' ||
        m.languageCode.length > 32 ||
        typeof m.selectedText !== 'string' ||
        typeof m.sentence !== 'string' ||
        !Number.isSafeInteger(m.start) ||
        m.start < 0
    )
        return false;
    if (m.tooLong === true) return !m.selectedText && !m.sentence && !m.start;
    return (
        m.tooLong === false &&
        !!m.selectedText.trim() &&
        m.selectedText.length <= 2000 &&
        m.selectedText.split(/\s+/).length <= 25 &&
        m.sentence.length <= 4000 &&
        m.sentence.slice(m.start, m.start + m.selectedText.length) === m.selectedText
    );
}

export async function receiveCalibreSelection(browser, sender, message) {
    if (!validCalibreSelection(sender, browser.runtime.id, message)) return;
    const tabId = sender.tab.id;
    const [owner, frame] = await Promise.all([
        browser.tabs.sendMessage(tabId, { action: 'calibreOwner' }, { frameId: 0 }),
        browser.tabs.sendMessage(
            tabId,
            {
                action: 'checkSelectionDocument',
                navigationId: message.navigationId,
            },
            { documentId: sender.documentId },
        ),
    ]);
    if (
        !frame?.current ||
        !owner?.origin ||
        !/^https?:\/\//.test(owner.origin) ||
        new URL(owner.origin).origin !== owner.origin
    )
        return;
    const snapshot = boundedSelectionSnapshot(
        {
            ...message,
            error: message.tooLong ? 'Selection too long' : '',
        },
        sender,
    );
    // Keep the real frame on the snapshot. Only the verified top-level origin is
    // used for permission scope. No library, book identifier, title or URL in provenance.
    snapshot.url = owner.origin;
    snapshot.calibre = true;
    if (!message.tooLong) {
        const binding = createSelectionSourceBinding({
            forceTextDocument: true,
            tabId,
            frameId: 0,
            navigationId: message.navigationId,
            languageCode: message.languageCode,
            selectedText: message.selectedText,
            containerText: message.sentence,
            rangeStart: message.start,
            rangeEnd: message.start + message.selectedText.length,
        });
        if (binding.ok)
            snapshot.sourceBinding = {
                ...binding.binding,
                documentId: sender.documentId,
                readerFrameId: sender.frameId,
            };
    }
    await browser.storage.session.set({ sidePanel_textSelected: snapshot });
}
