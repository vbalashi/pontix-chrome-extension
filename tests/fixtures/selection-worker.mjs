import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const stored = {};
const session = {
    async set(items) { Object.assign(stored, items); },
    async get(key) { return { [key]: stored[key] }; },
    async remove(key) { delete stored[key]; },
};
const panel = { id: 'pontix', url: 'chrome-extension://pontix/html/sidebar.html' };
const page = { id: 'pontix', url: 'https://article.test', tab: { id: 7 }, frameId: 0 };
let receive;
globalThis.chrome = {
    runtime: {
        id: 'pontix',
        getURL: name => 'chrome-extension://pontix/' + name,
        onInstalled: { addListener() {} },
        onMessage: { addListener(listener) { receive = listener; } },
    },
    storage: { session },
};
await import(pathToFileURL(path.join(process.argv[2], 'background.js')));

function send(request, sender) {
    return new Promise(resolve => receive(request, sender, resolve));
}
function consume(tabId, sender = panel) {
    return send({ version: 1, action: 'consumeSelectionSnapshot', tabId }, sender);
}
const capture = { action: 'textSelected', source: 'translatorContentScript', selectedText: 'fixture' };
await send(capture, page);
assert.equal((await consume(7, page)).success, false);
assert.equal((await consume(8)).selection, null);
const claims = await Promise.all([consume(7), consume(7)]);
assert.deepEqual(claims.map(result => result.selection?.selectedText ?? null), ['fixture', null]);
assert.deepEqual(stored, {});

await send(capture, page);
stored.sidePanel_textSelected.expiresAt = Date.now() - 1;
assert.equal((await consume(7)).selection, null);
assert.deepEqual(stored, {});
