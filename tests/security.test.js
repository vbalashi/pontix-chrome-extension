const {
    PONTIX_SELECTION_TTL_MS,
    boundedSelectionSnapshot,
    isSelectionFresh,
    redactForLog,
    sanitizeSettingsForSync,
    shouldAttach2000NlBearer,
    validateInternalMessage,
} = require('../src/scripts/security.cjs');

test('selection snapshots are bounded and expire', () => {
    const now = 1_000;
    const snapshot = boundedSelectionSnapshot(
        { selectedText: 'x'.repeat(3000), sentence: 'hello' },
        { id: 'ext', frameId: 0, tab: { id: 12, url: 'https://example.test' } },
        now,
    );

    expect(snapshot.selectedText).toHaveLength(2000);
    expect(snapshot.tabId).toBe(12);
    expect(isSelectionFresh(snapshot, now + PONTIX_SELECTION_TTL_MS - 1)).toBe(true);
    expect(isSelectionFresh(snapshot, now + PONTIX_SELECTION_TTL_MS + 1)).toBe(false);
});

test('message validation rejects cross-frame selection capture', () => {
    expect(validateInternalMessage(
        { action: 'textSelected' },
        { id: 'ext', frameId: 7, tab: { id: 12 } },
        'ext',
    )).toEqual({ ok: false, error: 'unsupported_frame_context' });
});

test('sync settings remove provider api keys', () => {
    expect(sanitizeSettingsForSync({
        theme: 'dark',
        apiKeys: { openai: 'secret' },
    })).toEqual({ theme: 'dark' });
});

test('redaction hides secrets and selected text', () => {
    expect(redactForLog({
        apiKey: 'secret',
        selectedText: 'private text',
        nested: { refreshToken: 'token' },
    })).toEqual({
        apiKey: '[redacted-secret]',
        selectedText: '[redacted-content]',
        nested: { refreshToken: '[redacted-secret]' },
    });
});

test('2000nl bearer attachment is allowlisted', () => {
    expect(shouldAttach2000NlBearer('https://app.2000nl.app/api/platform/v1/session')).toBe(true);
    expect(shouldAttach2000NlBearer('https://app.2000nl.app/api/connect/token')).toBe(true);
    expect(shouldAttach2000NlBearer('https://2000.dilum.io/api/platform/v1/session')).toBe(false);
    expect(shouldAttach2000NlBearer('https://app.2000nl.app.example.org/api/connect/token')).toBe(false);
    expect(shouldAttach2000NlBearer('http://app.2000nl.app/api/connect/token')).toBe(false);
    expect(shouldAttach2000NlBearer('https://audiofilms-api.dilum.io/api/platform/v1/session')).toBe(false);
    expect(shouldAttach2000NlBearer('https://app.2000nl.app/anything')).toBe(false);
});

const panel = { id: 'ext', url: 'chrome-extension://ext/html/sidebar.html' };

test.each([
    { action: 'connect2000nl' },
    { action: 'disconnect2000nl' },
    { action: 'get2000nlSession' },
    { action: 'platformLookup', query: 'huis' },
    { action: 'platformSearch', query: 'huis', languageCode: 'nl' },
    { action: 'platformCardDraft', text: 'huis', languageCode: 'nl', contextText: 'dit huis' },
    { action: 'platformTextTranslation', text: 'een huis' },
    { action: 'platformAction', platformAction: 'start-learning' },
])('requires a versioned top-level panel sender for $action', fields => {
    const message = { version: 1, ...fields };
    expect(validateInternalMessage(message, panel, 'ext')).toEqual({ ok: true, action: fields.action });
    for (const sender of [
        { ...panel, url: 'https://example.test', tab: { id: 1 } },
        { ...panel, frameId: 1 }, { id: 'ext' }, { ...panel, id: 'other' },
    ]) {
        expect(validateInternalMessage(message, sender, 'ext').ok).toBe(false);
    }
    for (const extra of [{ version: 0 }, { baseUrl: 'https://example.test' }, { clientId: 'other' }]) {
        expect(validateInternalMessage({ ...message, ...extra }, panel, 'ext').ok).toBe(false);
    }
});

test.each([
    { action: 'platformLookup', query: ' ' },
    { action: 'platformLookup', query: 'x'.repeat(2001) },
    { action: 'platformTextTranslation', text: 10 },
    { action: 'platformSearch', query: 'huis', languageCode: 'invalid' },
    { action: 'platformCardAction', entryId: 'fixture', operation: 'delete' },
    { action: 'platformSaveDraft', draft: { headword: 'huis' } },
    { action: 'platformCardDraft', text: 'huis' },
    { action: 'platformTextTranslation', text: 'huis', contextText: 'x'.repeat(4001) },
    { action: 'platformTextTranslation', text: 'huis', targetLanguageCode: 'not/a/language' },
])('rejects invalid $action input before network work', payload => {
    expect(validateInternalMessage({ version: 1, ...payload }, panel, 'ext').ok).toBe(false);
});


test('the Chrome manifest uses the public key of the registered Pontix store item', () => {
    const { createHash, createPublicKey } = require('node:crypto');
    const manifest = require('../src/manifest/manifest.json');
    const der = Buffer.from(manifest.key, 'base64');
    expect(createPublicKey({ key: der, format: 'der', type: 'spki' }).type).toBe('public');
    const id = createHash('sha256').update(der).digest('hex').slice(0, 32)
        .replace(/[0-9a-f]/g, digit => 'abcdefghijklmnop'[parseInt(digit, 16)]);
    expect(id).toBe('ofmhmmhipihfilncknbacapjhdfhjnhn');
});

test('private collection commands only accept their own bounded, owner-scoped fields', () => {
    const base = { version: 1, ownerId: 'account', languageCode: 'nl' };
    const sourceBinding = { bindingVersion: 'pontix-selection-v1', frameId: 0, tabId: 7, navigationId: 'nav',
        selectedText: 'huis', selectionHash: 'selection', contextHash: 'context', charStart: 0, charEnd: 4,
        source: { kind: 'web_page' } };
    const read = { ...base, action: 'platformCollections' };
    const create = { ...base, action: 'platformCreateCollection', sourceBinding, name: 'Reading' };
    const add = { ...base, action: 'platformAddToCollection', sourceBinding,
        entryId: 'c33a2f47-d3ff-4526-a407-fae974122a93', listId: 'd29ab9f6-7530-4684-be22-67b1fca0471a' };
    for (const message of [read, create, add]) {
        expect(validateInternalMessage(message, panel, 'ext').ok).toBe(true);
        for (const extra of [{ version: 2 }, { ownerId: ' ' }, { languageCode: 'nl&query=foo' },
            { languageCode: 'auto' }, { cursor: {} }, { audience: 'public' }, { sourceContext: {} }]) {
            expect(validateInternalMessage({ ...message, ...extra }, panel, 'ext').ok).toBe(false);
        }
    }
    for (const invalid of [{ ...read, sourceBinding }, { ...create, name: '  ' }, { ...create, name: 'a'.repeat(101) },
        { ...create, name: 'a\nb' }, { ...add, listId: 'other' }, { ...add, entryId: '' },
        { ...create, sourceBinding: {} }, { ...add, sourceBinding: { ...sourceBinding, frameId: 2 } }]) {
        expect(validateInternalMessage(invalid, panel, 'ext').ok).toBe(false);
    }
});

test('only a boolean restore signal can suppress an automatic translation', () => {
    const sender = { id: 'ext', frameId: 0, tab: { id: 1 } };
    const request = { version: 1, action: 'textSelected', restored: true };
    expect(validateInternalMessage(request, sender, 'ext').ok).toBe(true);
    expect(boundedSelectionSnapshot(request, sender).restored).toBe(true);
    expect(validateInternalMessage({ ...request, restored: 'true' }, sender, 'ext').ok).toBe(false);
});
