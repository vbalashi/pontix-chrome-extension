// Access is scoped to the open panel, sending account, destination and origin.
// No site or selected text is persisted. A new selection cannot inherit a one-off click.
export function accessScope(selection, session, useAI = session.connected) {
    if (selection.manual || selection.explicitExcerpt || !selection.url) return null;
    try {
        const url = new URL(selection.url);
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        if (session.connected && !session.user?.id) return null;
        return {
            host: url.host,
            key: JSON.stringify([
                url.origin,
                selection.calibre ? 'calibre' : 'page',
                useAI ? 'platform' : 'google',
                session.connected ? session.user.id : null,
            ]),
        };
    } catch {
        return null;
    }
}

export async function selectionLanguage({ selectedText, sentence, sourceBinding, sentenceHint }, detect) {
    const hint = sourceBinding?.source?.languageCode?.toLowerCase().split('-')[0];
    const identify = async (text) => {
        if (!text) return null;
        try {
            const result = await detect(text);
            const best = result?.languages?.[0];
            const code = best?.language?.toLowerCase().split('-')[0];
            if (!code || !/^[a-z]{2,3}$/.test(code) || code === 'und' || best.percentage < 70) return null;
            return { code, reliable: result.isReliable };
        } catch {
            return null;
        }
    };
    const part = await identify(selectedText);
    if (part?.reliable && selectedText.trim().split(/\s+/).length >= 3) return part.code;
    const context = sentence && sentence !== selectedText ? await identify(sentence) : null;
    if (context?.reliable || (context && (context.code === hint || context.code === part?.code)))
        return context.code;
    if (part?.reliable) return part.code;
    if (context && selectedText.length <= 5) return context.code;
    // Only the larger view of the same selection may inherit an uncertain
    // detection. Never apply a document-wide language to the next selection.
    if (selectedText === sentence && /^[a-z]{2,3}$/.test(sentenceHint) && sentenceHint !== 'und')
        return sentenceHint;
    return 'auto';
}

export async function translateForReader({ reader, selection, languageCode, ownerId, target, current }) {
    const text = selection.selectedText;
    if (!current()) return null;
    if (!ownerId) return reader('basicTranslation', { text, languageCode, target });
    const args = { text, languageCode, ownerId, target, context: selection.sentence || text };
    return poll(reader, 'accountTranslation', args, current);
}

export function phraseInput(selection) {
    const text = selection.selectedText;
    let context = selection.sentence || text;
    let start = selection.readingOffset ?? selection.sourceBinding?.charStart;
    if (!Number.isInteger(start) || start < 0 || context.slice(start, start + text.length) !== text) {
        start = context.indexOf(text);
        if (start < 0 || context.lastIndexOf(text) !== start) {
            start = 0;
            context = text;
        }
    }
    return { text, context, start };
}

export const maxReaderTargets = 4;

export function readingLanguages(preferences, languages) {
    const valid = (list) => Array.isArray(list) ? list.filter((code) => Object.hasOwn(languages, code)) : [];
    const selected = [...new Set(valid(preferences.targets))];
    const favorites = valid(preferences.favorites);
    const targets = selected.length ? selected : ['ru', 'en'];
    // Keep every formerly active language available, even after the next settings write.
    return {
        targets: targets.slice(0, maxReaderTargets),
        favorites: [...new Set([...(favorites.length ? favorites : ['ru', 'en', 'de']), ...targets])],
    };
}

export async function loadAligned({ reader, selection, ownerId, targets, current }) {
    if (!targets.length || targets.length > maxReaderTargets) return { success: false, error: 'invalid_targets' };
    return poll(reader, 'accountPhrase', { ownerId, ...phraseInput(selection), targets }, current);
}

async function poll(reader, action, args, current) {
    // Only continue when the server explicitly reports work in progress.
    const deadline = Date.now() + 60000;
    let delay = 1000;
    let response;
    while (current()) {
        if (response && Date.now() >= deadline) return response;
        response = await reader(action, args);
        if (!response.success || response.result?.status !== 'pending') return response;
        const wait = Math.max(delay, response.result.retryAfterMs);
        if (!Number.isFinite(wait) || Date.now() + wait >= deadline) return response;
        await new Promise((done) => setTimeout(done, wait));
        delay = Math.min(6000, delay * 2);
    }
    return null;
}

// Production versions predating capability negotiation accept up to 25 words.
export const legacyAlignmentLimit = 25;
export const wordCount = text => (text.match(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu) || []).length;

// A sentence is a new, explicit translation scope, never a new page selection.
export function sentenceSelection(selection, sentenceHint, limit = legacyAlignmentLimit) {
    const text = selection.sentence?.trim();
    if (!text || text.length > 2000 || !text.includes(selection.selectedText)) return null;
    const count = wordCount(text);
    if (count <= wordCount(selection.selectedText)) return null;
    return {
        ...selection,
        languageCode: undefined,
        sentenceHint: sentenceHint || selection.languageCode,
        selectedText: text,
        sentence: text,
        plainOnly: count > limit,
    };
}
