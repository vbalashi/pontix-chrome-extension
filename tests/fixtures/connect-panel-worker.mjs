import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
let receive;
const records = {};
const calls = [];
const entryId = 'c33a2f47-d3ff-4526-a407-fae974122a93';
const eventId = 'd29ab9f6-7530-4684-be22-67b1fca0471a';
let currentDocument = true;
const binding = { bindingVersion: 'pontix-selection-v1', frameId: 0, tabId: 7, navigationId: 'nav-1', documentId: 'doc-1',
    selectedText: 'huis', selectionHash: 'selection-hash', contextHash: 'context-hash', charStart: 2, charEnd: 6,
    source: { kind: 'web_page', canonicalUrl: 'https://user:pass@example.test/article?private=yes#part', titleObservation: 'private' } };
const local = {
    async set(items) { Object.assign(records, items); },
    async get(key) { return { [key]: records[key] }; },
    async remove(keys) { for (const key of [].concat(keys)) delete records[key]; },
};
const panel = { id: 'pontix', url: 'chrome-extension://pontix/html/sidebar.html' };
globalThis.chrome = {
    identity: {
        getRedirectURL: () => 'https://pontix.chromiumapp.org/',
        async launchWebAuthFlow({ url }) {
            const authorize = new URL(url);
            assert.equal(authorize.origin, 'https://app.2000nl.app');
            assert.equal(authorize.searchParams.get('client_id'), 'pontix_chrome');
            return this.getRedirectURL() + '?code=fixture&state=' + authorize.searchParams.get('state');
        },
    },
    runtime: {
        id: 'pontix',
        onInstalled: { addListener() {} },
        onMessage: { addListener(listener) { receive = listener; } },
    },
    tabs: {
        async get(id) { return { id, active: true }; },
        async sendMessage(id, message, target) {
            assert.equal(id, 7);
            assert.deepEqual(message, { action: 'checkSelectionDocument', navigationId: 'nav-1' });
            assert.deepEqual(target, { documentId: 'doc-1' });
            return { current: currentDocument };
        },
    },
    storage: { local },
};
let phraseReply = { status: 'pending', retryAfterMs: 2000 };
globalThis.fetch = async (url, init) => {
    const { origin, pathname } = new URL(url);
    assert.equal(origin, 'https://app.2000nl.app');
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    calls.push(pathname);
    let response;
    if (pathname === '/api/connect/token') {
        assert.equal(body.grant_type, 'authorization_code');
        response = { access_token: 'fixture-access', refresh_token: 'fixture-refresh', user: { id: 'account-1' }, expires_at: Math.floor(Date.now()/1000) + 3600 };
    } else {
        assert.equal(init.headers.Authorization, 'Bearer fixture-access');
        if (pathname === '/api/platform/v1/lookup') {
            assert.equal(body.intent, 'dictionary-lookup');
            assert.equal(body.includeUserState, true);
            response = { items: [{ availableActions: ['copy-to-user-dictionary'], match: { relation: 'exact' },
                cardCapabilitiesByType: { 'word-to-definition': { actions: ['review-card'], reviewResults: ['success', 'fail'] } },
                entry: { id: entryId, languageCode: 'nl', headword: 'huis', raw: { private: true }, content: {
                headwordTranslation: 'house', summary: { definition: 'woning', definitionTranslation: 'dwelling' },
            } } }] };
        } else if (pathname === '/api/platform/v1/search') {
            assert.deepEqual(body, { query: 'huis', languageCode: 'nl', group: 'examples', limit: 8 });
            response = { groups: [{ id: 'examples', items: [{ entry: { headword: 'huis' }, field: { group: 'idiom', text: 'in huis halen' } }] }] };
        } else if (pathname.endsWith('/draft')) {
            assert.deepEqual(body, { clickedForm: 'dit huis', contextText: 'Dit huis is groot.', languageCode: 'nl' });
            response = { ok: true, draft: { draftSetId: 'draftSet', candidateId: 'candidate', revision: 1, languageCode: 'nl', item: {
                entry: { headword: 'huis', content: { headword: 'huis', summary: { definition: 'woning' } } },
            } } };
        } else if (pathname.endsWith('/generated-entry')) {
            assert.equal(body.item.entry.content.summary.definition, 'woning');
            assert.ok(!JSON.stringify(body).includes('Dit huis is groot.'));
            response = { ok: true, entryId };
        } else if (pathname.endsWith('/actions')) {
            assert.equal(body.clientEventId, eventId);
            assert.equal(body.cardTypeId, 'word-to-definition');
            assert.equal(body.action, 'review-card');
            assert.equal(body.result, 'fail');
            assert.deepEqual(body.sourceContext.source, { kind: 'web_page', canonicalUrl: 'https://example.test/article' });
            response = { ok: true, entryId };
        } else {
            assert.equal(pathname, '/api/platform/v1/text-translation');
            assert.deepEqual(body, { text: 'dit huis', contextText: 'Dit huis is groot.', sourceLanguageCode: 'auto', purpose: 'pontix-phrase' });
            response = phraseReply;
        }
    }
    return { ok: true, json: async () => response };
};

await import(pathToFileURL(path.join(process.argv[2], 'background.js')));
function send(action, fields, sender = panel) {
    return new Promise(resolve => receive({ version: 1, action, ...fields }, sender, resolve));
}

const phrase = { text: 'dit huis', contextText: 'Dit huis is groot.' };
assert.equal((await send('platformTextTranslation', phrase)).error, 'missing_2000nl_session');
assert.equal((await send('connect2000nl', {}, { ...panel, url: 'https://example.test' })).success, false);
assert.equal((await send('connect2000nl', { baseUrl: 'https://example.test' })).success, false);
assert.equal(calls.length, 0);
const connected = await send('connect2000nl');
assert.equal(connected.session.connected, true);
assert.ok(!JSON.stringify(connected).includes('fixture-access'));
const word = await send('platformLookup', { query: 'huis' });
assert.deepEqual(word.result.items, [{ entryId, matchRelation: 'exact', languageCode: 'nl', ownerId: 'account-1', actions: ['save', 'remember', 'forgot'], headword: 'huis', partOfSpeech: '', definition: 'woning', definitionTranslation: 'dwelling', headwordTranslation: 'house' }]);
assert.deepEqual((await send('platformTextTranslation', phrase)).result, phraseReply);
phraseReply = { status: 'ready', translatedText: 'this house', literalTranslatedText: 'this building', translatorComment: 'Demonstrative' };
assert.deepEqual((await send('platformTextTranslation', phrase)).result, phraseReply);
assert.deepEqual(calls, ['/api/connect/token', '/api/platform/v1/lookup', '/api/platform/v1/text-translation', '/api/platform/v1/text-translation']);

const search = await send('platformSearch', { query: 'huis', languageCode: 'nl' });
assert.deepEqual(search.result.items, [{ headword: 'huis', text: 'in huis halen', kind: 'idiom' }]);
const preview = await send('platformCardDraft', { ...phrase, languageCode: 'nl' });
assert.equal(preview.result.definition, 'woning');
const draft = preview.result.draft;
assert.equal((await send('platformSaveDraft', { draft: { ...draft, ownerId: 'account-2' } })).error, '2000nl_session_changed');
assert.deepEqual((await send('platformSaveDraft', { draft })).result, { entryId });
const action = { entryId, operation: 'forgot', ownerId: 'account-1', clientEventId: eventId, sourceBinding: binding };
assert.deepEqual((await send('platformCardAction', action)).result, { entryId });
currentDocument = false;
assert.equal((await send('platformCardAction', action)).error, 'stale_selection');
assert.equal((await send('platformCardAction', { ...action, clientEventId: 'x' })).error, 'invalid_card_action');
assert.deepEqual(calls.slice(4), ['/api/platform/v1/search', '/api/platform/v1/user-dictionary/generated-entry/draft',
    '/api/platform/v1/user-dictionary/generated-entry', '/api/platform/v1/actions']);
