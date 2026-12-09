import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
let receive;
const records = {};
const calls = [];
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
            assert.equal(authorize.origin, 'https://2000.dilum.io');
            assert.equal(authorize.searchParams.get('client_id'), 'pontix_chrome');
            return this.getRedirectURL() + '?code=fixture&state=' + authorize.searchParams.get('state');
        },
    },
    runtime: {
        id: 'pontix',
        onInstalled: { addListener() {} },
        onMessage: { addListener(listener) { receive = listener; } },
    },
    storage: { local },
};
let phraseReply = { status: 'pending', retryAfterMs: 2000 };
globalThis.fetch = async (url, init) => {
    const { origin, pathname } = new URL(url);
    assert.equal(origin, 'https://2000.dilum.io');
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    calls.push(pathname);
    let response;
    if (pathname === '/api/connect/token') {
        assert.equal(body.grant_type, 'authorization_code');
        response = { access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_at: Math.floor(Date.now()/1000) + 3600 };
    } else {
        assert.equal(init.headers.Authorization, 'Bearer fixture-access');
        if (pathname === '/api/platform/v1/lookup') {
            assert.equal(body.intent, 'dictionary-lookup');
            assert.equal(body.includeUserState, false);
            response = { items: [{ entry: { headword: 'huis', raw: { private: true }, content: {
                headwordTranslation: 'house', summary: { definition: 'woning', definitionTranslation: 'dwelling' },
            } } }] };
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
assert.deepEqual(word.result.items, [{ headword: 'huis', partOfSpeech: '', definition: 'woning', definitionTranslation: 'dwelling', headwordTranslation: 'house' }]);
assert.deepEqual((await send('platformTextTranslation', phrase)).result, phraseReply);
phraseReply = { status: 'ready', translatedText: 'this house' };
assert.deepEqual((await send('platformTextTranslation', phrase)).result, phraseReply);
assert.deepEqual(calls, ['/api/connect/token', '/api/platform/v1/lookup', '/api/platform/v1/text-translation', '/api/platform/v1/text-translation']);
