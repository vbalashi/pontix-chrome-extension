import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ownerId = 'account-1';
const listId = 'c33a2f47-d3ff-4526-a407-fae974122a93';
const entryId = 'd29ab9f6-7530-4684-be22-67b1fca0471a';
const otherId = 'a4d0146c-9145-4ba2-977a-54a9eb39eb40';
const languageCode = 'nl';
const name = 'Reading · NL';
const sourceBinding = {
    bindingVersion: 'pontix-selection-v1', frameId: 0, tabId: 7, navigationId: 'nav-1', documentId: 'doc-1',
    selectedText: 'huis', selectionHash: 'selection-hash', contextHash: 'context-hash', charStart: 2, charEnd: 6,
    source: { kind: 'web_page', canonicalUrl: 'https://example.test/article?private=yes', titleObservation: 'private' },
};
const panel = { id: 'pontix', url: 'chrome-extension://pontix/html/sidebar.html' };
const fields = { languageCode, ownerId };
const add = { ...fields, listId, entryId, sourceBinding };
const create = { ...fields, name, sourceBinding };
const createdAt = '2026-01-02T03:04:05.001000Z';
const catalog = { revision: 1, nextCursor: null, collections: [
    { id: listId, name, itemCount: 0, ownership: 'owned', isShared: false, labelIds: [otherId], createdAt },
    { id: otherId, name, itemCount: 5, ownership: 'owned', isShared: true, labelIds: [], createdAt },
    { id: entryId, name, itemCount: 8, ownership: 'received', isShared: false, labelIds: [], createdAt },
] };
const item = {
    entry: { id: entryId, headword: 'huis', languageCode }, match: { relation: 'exact' },
    availableActions: ['add-to-list'],
    listMemberships: [{ kind: 'user', id: otherId, name: 'private' }, { kind: 'curated', id: entryId }],
};
let receive;
let currentDocument = true;
const session = { access_token: 'fixture', user: { id: ownerId }, expires_at: Math.floor(Date.now()/1000) + 3600 };
globalThis.chrome = {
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
    storage: { local: { async get(key) { return { [key]: session }; } } },
};
const calls = [];
let onCatalog = () => catalog;
let lookup = item;
let receipt;
globalThis.fetch = async (url, init) => {
    const { origin, pathname, searchParams } = new URL(url);
    calls.push(pathname.split('/').at(-1));
    assert.equal(origin, 'https://app.2000nl.app');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer fixture');
    let body;
    if (pathname === '/api/platform/v1/collections') {
        assert.equal(init.method, 'GET');
        assert.equal(init.body, undefined);
        assert.equal(searchParams.get('languageCode'), 'nl');
        assert.equal(searchParams.get('limit'), '100');
        assert.deepEqual([...searchParams.keys()].filter(k => k !== 'cursor'), ['languageCode', 'limit']);
        body = onCatalog(searchParams);
    } else {
        assert.equal(init.method, 'POST');
        const request = JSON.parse(init.body);
        if (pathname === '/api/platform/v1/lookup') {
            assert.deepEqual(request, { query: 'huis', languageCode, includeUserState: true,
                includeTranslations: false, contextText: '', intent: 'dictionary-lookup' });
            body = { items: [lookup] };
        } else {
            assert.equal(pathname, '/api/platform/v1/actions');
            const action = request.action;
            if (action === 'create-user-list') {
                assert.deepEqual(request, { action, languageCode, name });
                body = { ok: true, action, listId, list: { id: listId, name, kind: 'user' } };
            } else {
                assert.deepEqual(request, { action: 'add-to-list', entryId, listId });
                body = { ok: true, action, entryId, listId };
            }
            if (receipt) body = receipt;
        }
    }
    return { ok: !body.error, status: body.error ? 409 : 200, json: async () => body };
};

await import(pathToFileURL(path.join(process.argv[2], 'background.js')));
function send(action, payload, sender = panel) {
    return new Promise(resolve => receive({ version: 1, action, ...payload }, sender, resolve));
}

for (const [action, payload] of [['platformCollections', fields], ['platformCreateCollection', create], ['platformAddToCollection', add]]) {
    assert.equal((await send(action, payload, { ...panel, url: 'https://example.test' })).error, 'invalid_panel_sender');
    assert.equal((await send(action, { ...payload, confirmAudience: true })).error, 'invalid_command');
    assert.equal((await send(action, { ...payload, ownerId: 'other' })).error, '2000nl_session_changed');
}
currentDocument = false;
assert.equal((await send('platformCreateCollection', create)).error, 'stale_selection');
assert.equal((await send('platformAddToCollection', add)).error, 'stale_selection');
assert.equal(calls.length, 0);
currentDocument = true;

assert.deepEqual(await send('platformCollections', fields),
    { success: true, result: { collections: [{ id: listId, name, itemCount: 0 }], truncated: false } });
assert.deepEqual(await send('platformCreateCollection', create), { success: true, result: { listId, name } });
assert.deepEqual(await send('platformAddToCollection', add), { success: true, result: { listId, entryId } });
assert.deepEqual(calls.splice(0), ['collections', 'actions', 'lookup', 'collections', 'actions']);

for (const changed of [{ match: { relation: 'inflection' } }, { availableActions: [] },
    { entry: { ...item.entry, id: otherId } }, { entry: { ...item.entry, languageCode: 'de' } }]) {
    lookup = { ...item, ...changed };
    assert.equal((await send('platformAddToCollection', add)).error, 'entry_unavailable');
}
lookup = item;
for (const id of [otherId, entryId]) {
    assert.equal((await send('platformAddToCollection', { ...add, listId: id })).error, 'collection_unavailable');
}
onCatalog = () => ({ ...catalog, collections: [{ id: listId, name, ownership: 'owned' }] });
assert.equal((await send('platformAddToCollection', add)).error, 'collection_unavailable');
onCatalog = () => { currentDocument = false; return catalog; };
assert.equal((await send('platformAddToCollection', add)).error, 'stale_selection');
currentDocument = true;
onCatalog = () => { session.user.id = 'changed'; return catalog; };
assert.equal((await send('platformAddToCollection', add)).error, '2000nl_session_changed');
session.user.id = ownerId;
assert.equal(calls.splice(0).includes('actions'), false);

const firstPage = Array.from({ length: 100 }, (_, i) => ({
    ...catalog.collections[1], id: 'c33a2f47-d3ff-4526-a407-' + String(i).padStart(12, '0'),
}));
const nextCursor = { id: firstPage.at(-1).id, key: createdAt, scope: 'a'.repeat(64) };
onCatalog = search => {
    if (!search.has('cursor')) return { revision: 1, collections: firstPage, nextCursor };
    assert.deepEqual(JSON.parse(search.get('cursor')), nextCursor);
    return catalog;
};
assert.deepEqual((await send('platformCollections', fields)).result.collections, [{ id: listId, name, itemCount: 0 }]);
assert.deepEqual(calls.splice(0), ['collections', 'collections']);
onCatalog = () => catalog;
receipt = { error: 'collection_audience_confirmation_required', detail: 'private' };
assert.deepEqual(await send('platformAddToCollection', add),
    { success: false, error: 'collection_audience_confirmation_required', status: 409 });
assert.deepEqual(calls.splice(0), ['lookup', 'collections', 'actions']);
receipt = { ok: true, action: 'add-to-list', entryId, listId: otherId };
assert.equal((await send('platformAddToCollection', add)).error, 'invalid_collection_receipt');
receipt = { error: 'duplicate_user_list' };
assert.equal((await send('platformCreateCollection', create)).error, 'duplicate_user_list');
assert.deepEqual(calls.splice(0), ['lookup', 'collections', 'actions', 'actions']);
