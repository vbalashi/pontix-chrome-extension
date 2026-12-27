// Run from the repository root with a fresh build/, Node 22+, OpenSSL,
// playwright-core on NODE_PATH, and CHROME_BINARY pointing to Chrome for Testing.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');

const origin = 'https://app.2000nl.app';
const article = 'http://pontix.test/';
const word = 'boek';
const phrase = 'een nieuw boek';
const sentence = 'Zij leest een nieuw boek.';
const longSentence = 'De lezer heeft vandaag in de bibliotheek een heel interessant verhaal gevonden en hij wil het graag nog een keer lezen als hij er morgen weer is.';
const definition = 'Een verzameling bladzijden.';
const translation = 'a new book';
const literal = 'one new book';
const example = 'Ik koop een nieuw boek.';
const draftDefinition = 'Een boek dat net is verschenen.';
const entryId = 'eef9fb40-8f04-40d0-8641-64f2487580b4';
const copiedId = '6b9db011-2ae3-42f3-97aa-71651afacf04';

async function until(label, check) {
    const deadline = Date.now() + 15000;
    do {
        const value = await check();
        if (value) return value;
        await delay(80);
    } while (Date.now() < deadline);
    throw new Error('Timed out waiting for ' + label);
}

function fixtureServer(dir, reader=false) {
    const key = path.join(dir, 'key.pem');
    const cert = path.join(dir, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
        '-subj', '/CN=app.2000nl.app', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const partnerCalls = [];
    const calls = { authorize: 0, approve: 0, exchange: 0, lookup: 0, translate: 0, revoke: 0, personal: 0, search: 0, draft: 0, saveDraft: 0 };
    const tokens = { access_token: randomUUID(), refresh_token: randomUUID() };
    const actions = [];
    const eventIds = new Set();
    const draftId = 'gds_fixture';
    const listId = randomUUID();
    const expectedClient = reader ? 'pontix_chrome_reader_test' : 'pontix_chrome';
    const expectedId = reader ? 'odbdniaogfjdkaalmomnjmlnpphhcnad' : 'ofmhmmhipihfilncknbacapjhdfhjnhn';
    const listName = reader ? 'Из Pontix · NL' : 'From Pontix · NL';
    const collections = { reads: 0, created: 0, added: 0 };
    const fragmentId = randomUUID(), alternateEntryId=randomUUID();
    let fragmentCreated = false;
    const candidateId = 'gdc_fixture';
    let learning = false;
    let grant;
    let failure;
    const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, async (req, res) => {
        try {
            const url = new URL(req.url, origin);
            const json = payload => {
                res.setHeader('content-type', 'application/json');
                res.end(JSON.stringify(payload));
            };
            if (reader && req.headers.host === 'api.openai.com') {
                assert.equal(url.pathname, '/v1/chat/completions');
                assert.ok(req.headers.authorization === 'Bearer local-test');
                let raw = '';
                for await (const chunk of req) raw += chunk;
                const request = JSON.parse(JSON.parse(raw).messages[1].content);
                assert.ok(request.selection === phrase && request.sentence === sentence);
                assert.deepEqual(request.targets, ['ru', 'en']);
                calls.personal++;
                const translations = [
                    { target: 'ru', segments: [{ text: 'новая ', ids: [1] }, { text: 'книга', ids: [2] }], glosses: ['артикль', 'новая', 'книга'], note: '' },
                    { target: 'en', segments: [{ text: 'a ', ids: [0] }, { text: 'new ', ids: [1] }, { text: 'book', ids: [2] }], glosses: ['a', 'new', 'book'], note: '' },
                ];
                return json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({source:'nl', translations}) } }] });
            }
            if(reader && req.headers.host==='api.mymemory.translated.net'){
                assert.ok(!req.headers.authorization);
                calls.personal++;
                json({responseStatus:200,responseData:{translatedText:'provider result'}});
                return;
            }
            if (req.headers.host === 'api-free.deepl.com') {
                if (url.pathname === '/v2/languages') {
                    json([{ language: 'FR', name: 'French' }, { language: 'RU', name: 'Russian' }]);
                    return;
                }
                assert.equal(url.pathname, '/v2/translate');
                assert.equal(req.method, 'POST');
                assert.ok(req.headers.authorization === 'DeepL-Auth-Key fixture:fx', 'uses the locally configured provider key');
                let raw = '';
                for await (const chunk of req) raw += chunk;
                const body = JSON.parse(raw);
                partnerCalls.push({ text: body.text[0], target: body.target_lang });
                json({ translations: [{ text: 'DeepL fixture result ' + body.target_lang }] });
                return;
            }
            if (req.headers.host === 'translate.googleapis.com') {
                const query = url.searchParams.get('q');
                if(reader&&process.env.READER_ACCESS_SMOKE){
                    assert.ok(!req.headers.authorization);
                    assert.ok([word,phrase].includes(query));
                    assert.ok(!url.searchParams.has('context'));
                }
                if (query === phrase || query === word) calls.personal++;
                res.setHeader('access-control-allow-origin', '*');
                json([[['Personal fixture result', query]]]);
                return;
            }
            if (url.pathname === '/connect/authorize') {
                const args = url.searchParams;
                assert.equal(args.get('response_type'), 'code');
                assert.equal(args.get('code_challenge_method'), 'S256');
                assert.equal(args.get('client_id'), expectedClient);
                assert.equal(args.get('redirect_uri'), 'https://' + expectedId + '.chromiumapp.org/');
                assert.deepEqual(args.get('scope').split(' ').sort(), ['offline_access', 'platform:read', 'platform:write']);
                assert.match(args.get('redirect_uri'), /^https:\/\/[a-p]{32}\.chromiumapp\.org\/$/);
                assert.ok(args.get('state'));
                calls.authorize++;
                grant = { challenge: args.get('code_challenge'), callback: args.get('redirect_uri'), state: args.get('state'), code: randomUUID() };
                res.setHeader('content-type', 'text/html');
                res.end('<form action="/fixture-consent" method="post"><button id="approve">Approve fixture consent</button></form>');
                return;
            }
            if (url.pathname === '/fixture-consent') {
                assert.equal(req.method, 'POST');
                calls.approve++;
                const callback = new URL(grant.callback);
                callback.searchParams.set('state', grant.state);
                callback.searchParams.set('code', grant.code);
                res.writeHead(302, { location: callback.href });
                res.end();
                return;
            }
            if (url.pathname === '/favicon.ico') {
                res.writeHead(204).end();
                return;
            }
            if (reader && url.pathname === '/api/platform/v1/entries/' + fragmentId) {
                assert.ok(fragmentCreated && req.headers.authorization === 'Bearer ' + tokens.access_token);
                return json({ item: { entry: { id: fragmentId, languageCode: 'nl', headword: 'een boek', content: { summary: { example: sentence } } } } });
            }
            if (reader && url.pathname === '/api/platform/v1/entries/' + entryId) {
                assert.equal(req.method, 'GET');
                assert.ok(req.headers.authorization === 'Bearer ' + tokens.access_token);
                json({ item: { entry: { id: entryId, languageCode: 'nl', headword: word, content: { summary: { definition } } } } });
                return;
            }
            if (url.pathname === '/api/platform/v1/collections') {
                assert.equal(req.method, 'GET');
                assert.ok(req.headers.authorization === 'Bearer ' + tokens.access_token);
                assert.equal(url.searchParams.get('languageCode'), 'nl');
                assert.equal(url.searchParams.get('limit'), '100');
                collections.reads++;
                const rows = [{ id: copiedId, name: 'Public', ownership: 'owned', isShared: true, itemCount: 3 }];
                if (collections.created) rows.push({ id: listId, name: listName, ownership: 'owned', isShared: false, itemCount: collections.added });
                json({ revision: 1, collections: rows, nextCursor: null });
                return;
            }
            assert.equal(req.method, 'POST');
            let raw = '';
            for await (const chunk of req) raw += chunk;
            const body = JSON.parse(raw);
            if (url.pathname === '/api/connect/token') {
                calls.exchange++;
                assert.equal(calls.approve, 1);
                assert.equal(body.grant_type, 'authorization_code');
                assert.equal(body.client_id, expectedClient);
                assert.equal(body.redirect_uri, grant.callback);
                assert.equal(body.code, grant.code);
                assert.ok(createHash('sha256').update(body.code_verifier).digest('base64url') === grant.challenge);
                json({ ...tokens, user: { id: '036aa355-6fb9-4583-84da-2bc27dccde5d' }, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'Bearer',
                    scope: 'platform:read platform:write offline_access' });
                return;
            }
            if (url.pathname === '/api/connect/revoke') {
                assert.equal(body.client_id, expectedClient);
                calls.revoke++;
                json({ revoked: true });
                return;
            }
            assert.ok(req.headers.authorization === 'Bearer ' + tokens.access_token, 'same fixture access token');
            if (reader && url.pathname === '/api/platform/v1/translation') {
                assert.ok(process.env.READER_ACCESS_SMOKE);
                assert.ok([entryId, alternateEntryId].includes(body.entryId));
                if (body.targetLang === 'ru') {
                    const reply = { entryId: body.entryId, targetLang: 'ru' };
                    if (body.observeOnly) return json({ ...reply, status: 'not_available' });
                    assert.equal(body.observeOnly, false);
                    calls.senseRequests = (calls.senseRequests || 0) + 1;
                    return json({ ...reply, status: 'ready', overlay: { headword: body.entryId === entryId ? 'книга' : 'бронь' } });
                }
                assert.equal(body.targetLang, 'en');
                assert.equal(body.observeOnly, true);
                return json({entryId:body.entryId,targetLang:'en',status:'ready',overlay:{
                    headword:body.entryId===entryId?'book':'reservation',meanings:[{definition:'Translated sense'}],
                }});
            }
            if (url.pathname === '/api/platform/v1/lookup') {
                calls.lookup++;
                if (reader && body.query === 'een boek') {
                    assert.equal(body.languageCode, 'nl');
                    assert.ok(!body.contextText || body.contextText === sentence);
                    return json({ items: fragmentCreated ? [{
                        entry: { id: fragmentId, headword: 'een boek', languageCode: 'nl', content: { summary: { example: sentence } } },
                        match: { relation: 'exact' }, availableActions: ['add-to-list'],
                        listMemberships: collections.added === 2 ? [{ id: listId, kind: 'user' }] : [],
                    }] : [] });
                }
                if (reader && body.query === phrase) {
                    const items = calls.saveDraft ? [{
                        entry: { id: copiedId, languageCode: 'nl', headword: phrase, content: { summary: { definition: draftDefinition } } },
                        match: { relation: 'exact' }, availableActions: ['add-to-list'],
                        listMemberships: collections.added === 2 ? [{ id: listId, kind: 'user' }] : [],
                    }] : [];
                    json({ query: phrase, items });
                    return;
                }
                if (body.query === phrase && calls.saveDraft === 1) {
                    assert.equal(body.contextText, sentence);
                    json({ query: phrase, items: [] });
                    return;
                }
                assert.equal(body.query, word);
                if(reader) assert.ok(!body.contextText || body.contextText===sentence || body.contextText===word);
                else assert.equal(body.contextText, body.includeTranslations ? sentence : '');
                assert.equal(body.languageCode, 'nl');
                const content = { headword: word, summary: { definition }, meanings: [{ definition }], sections: [{ kind: 'meaning', text: definition }] };
                if(reader && process.env.READER_ACCESS_SMOKE && body.includeTranslations) {
                    return json({query:word,items:[alternateEntryId,entryId].map(id=>({
                        entry:{id,languageCode:'nl',headword:word,content:{...content,summary:{definition,definitionTranslation:'Other account language'}}},
                        dictionary:{name:'Example NL',kind:'curated'},translation:{status:'ready',targetLanguageCode:'de'},
                        match:{queriedForm:word,relation:'exact'},availableActions:['add-to-list'],
                    }))});
                }
                const capability = learning
                    ? { phase: 'learning', actions: ['review-card'], reviewResults: ['fail', 'success'] }
                    : { phase: 'not-started', actions: ['start-learning'] };
                json({ query: word, items: [{
                    entry: { id: entryId, languageCode: 'nl', headword: word, content },
                    match: { queriedForm: word, relation: 'exact' },
                    cardCapabilitiesByType: { 'word-to-definition': capability },
                    availableActions: ['copy-to-user-dictionary', 'add-to-list'],
                    listMemberships: collections.added ? [{ id: listId, kind: 'user' }] : [],
                }] });
                return;
            }
            if (url.pathname === '/api/platform/v1/actions') {
                if (reader && body.action === 'create-user-entry') {
                    assert.deepEqual(body.entry, { headword: 'een boek', example: { source: sentence }, languageCode: 'nl' });
                    assert.equal(fragmentCreated, false);
                    fragmentCreated = true;
                    return json({ ok: true, action: body.action, entryId: fragmentId });
                }
                if (reader && body.action === 'add-to-list' && body.entryId === fragmentId) {
                    assert.equal(body.listId, listId);
                    assert.ok(fragmentCreated);
                    assert.equal(++collections.added, 2);
                    return json({ ok: true, action: body.action, entryId: fragmentId, listId });
                }
                if (body.action === 'create-user-list') {
                    assert.deepEqual(body, { action: 'create-user-list', languageCode: 'nl', name: listName });
                    assert.equal(++collections.created, 1);
                    json({ ok: true, action: body.action, listId, list: { id: listId, name: listName, kind: 'user' } });
                    return;
                }
                if (body.action === 'add-to-list') {
                    if (reader && body.entryId === copiedId) {
                        assert.equal(calls.saveDraft, 1);
                        assert.equal(++collections.added, 2);
                        json({ ok: true, action: body.action, entryId: copiedId, listId });
                        return;
                    }
                    assert.deepEqual(body, { action: 'add-to-list', entryId, listId });
                    assert.equal(collections.created, 1);
                    assert.equal(++collections.added, 1);
                    json({ ok: true, action: body.action, entryId, listId });
                    return;
                }
                assert.equal(body.entryId, entryId);
                assert.match(body.clientEventId, /^[0-9a-f-]{36}$/i);
                assert.ok(!eventIds.has(body.clientEventId));
                eventIds.add(body.clientEventId);
                assert.equal(body.sourceContext?.contractVersion, 'source-context-v2');
                if (body.action === 'review-card') {
                    assert.ok(learning);
                    assert.ok(['success', 'fail'].includes(body.result));
                } else if (body.action === 'start-learning') {
                    learning = true;
                } else {
                    assert.equal(body.action, 'copy-to-user-dictionary');
                }
                actions.push(body.result || body.action);
                json({ ok: true, entryId, ...(body.action === 'copy-to-user-dictionary' ? { copiedEntryId: copiedId } : {}) });
                return;
            }
            if (url.pathname === '/api/platform/v1/search') {
                assert.equal(body.query, phrase);
                assert.equal(body.languageCode, 'nl');
                assert.equal(body.group, 'examples');
                calls.search++;
                json({ groups: [{ id: 'examples', items: [{ kind: 'field-match',
                    entry: { id: entryId, headword: word }, field: { kind: 'example', text: example } }] }] });
                return;
            }
            if (url.pathname === '/api/platform/v1/user-dictionary/generated-entry/draft') {
                assert.equal(body.clickedForm, phrase);
                assert.equal(body.languageCode, 'nl');
                assert.equal(body.contextText, sentence);
                calls.draft++;
                json({ ok: true, draft: {
                    draftSetId: draftId, candidateId, revision: 1, clickedForm: phrase, languageCode: 'nl',
                    item: { entry: { headword: phrase, languageCode: 'nl',
                        content: { headword: phrase, languageCode: 'nl', summary: { definition: draftDefinition, example } } },
                        generation: { provider: 'openai', model: 'fixture' } },
                } });
                return;
            }
            if (url.pathname === '/api/platform/v1/user-dictionary/generated-entry') {
                assert.equal(body.draftSetId, draftId);
                assert.equal(body.candidateId, candidateId);
                assert.equal(body.revision, 1);
                assert.equal(body.item.entry.content.summary.definition, draftDefinition);
                calls.saveDraft++;
                json({ ok: true, entryId: copiedId });
                return;
            }
            if (url.pathname === '/api/platform/v1/text-translation') {
                calls.translate++;
                if(reader&&process.env.READER_ACCESS_SMOKE){
                    // DB468 accepts only the singular target and ignores Reader's extra fields.
                    if (body.text === phrase || (body.text === word && !body.format)) {
                        assert.equal(body.contextText, sentence);
                        assert.ok(['ru', 'en'].includes(body.targetLanguageCode));
                        if (body.format) assert.equal(body.targetLanguageCode, body.targets[0]);
                        return json({
                            status: 'ready', translationPolicyVersion: 'platform-text-translation-v3',
                            targetLanguageCode: body.targetLanguageCode,
                            translatorComment: body.targetLanguageCode === 'ru' ? 'Пояснение' : 'Explanation',
                            translatedText: (body.text === phrase ? 'phrase ' : 'word ') + body.targetLanguageCode,
                        });
                    }
                    if (body.text === longSentence) {
                        assert.equal(body.contextText, longSentence);
                        assert.equal(body.format, undefined);
                        assert.ok(['ru', 'en'].includes(body.targetLanguageCode));
                        return json({ status: 'ready', translatedText: 'long ' + body.targetLanguageCode, translatorComment: body.targetLanguageCode === 'ru' ? 'Только здесь' : '' });
                    }
                    assert.ok([word, sentence].includes(body.text) && body.contextText===sentence);
                    const whole = body.text === sentence;
                    const count = whole ? 5 : 1;
                    assert.deepEqual(body.targets, ['en', 'ru']);
                    assert.equal(body.format, 'reader-v1');
                    assert.equal(body.start, whole ? 0 : sentence.indexOf(word));
                    return json({format: body.format, source: 'nl', status: 'ready',
                        translations: body.targets.map(target => ({
                            target, segments: [{ text: whole ? (target === 'ru' ? 'Она читает новую книгу.' : 'She is reading a new book.') : (target === 'ru' ? 'книга' : 'book'), ids: [0] }],
                            glosses: Array(count).fill('word'), note: 'In this passage “een boek” means a book.',
                        })),
                    });
                }
                assert.equal(body.text, phrase);
                assert.equal(body.contextText, sentence);
                assert.equal(body.purpose, 'pontix-phrase');
                assert.equal(body.sourceLanguageCode, 'nl');
                assert.equal(body.targetLanguageCode, undefined);
                json({ status: 'ready', translatedText: translation, literalTranslatedText: literal, targetLanguageCode: 'en', translationId: 'fixture' });
                return;
            }
            throw new Error('Unexpected fixture route');
        } catch (error) {
            failure ??= error;
            res.writeHead(400).end();
        }
    });
    return { server, calls, partnerCalls, actions, collections, listId, check: () => { if (failure) throw failure; } };
}

// Chrome exposes its native side panel and identity dialog as DevTools targets.
// They are not always included in Playwright's browser context pages.
async function target(profile, match) {
    const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
    const info = await until('Chrome target', async () => {
        const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
        return targets.find(item => match(item.url));
    });
    const ws = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let sequence = 0;
    async function evaluate(expression) {
        const id = ++sequence;
        return new Promise((resolve, reject) => {
            ws.onmessage = event => {
                const message = JSON.parse(event.data);
                if (message.id !== id) return;
                if (message.error || message.result?.exceptionDetails) reject(new Error('Chrome evaluation failed'));
                else resolve(message.result.result.value);
            };
            ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, userGesture: true, returnByValue: true } }));
        });
    }
    return { evaluate, close: () => ws.close() };
}

async function run() {
    assert.ok(process.env.CHROME_BINARY, 'Set CHROME_BINARY to the Chrome for Testing executable');
    const build = path.resolve('build');
    assert.ok(fs.existsSync(path.join(build, 'manifest.json')), 'Run npm run package first');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pontix-connect-'));
    const profile = path.join(dir, 'profile');
    const fixture = fixtureServer(dir);
    let ctx;
    try {
        await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
        const port = fixture.server.address().port;
        ctx = await chromium.launchPersistentContext(profile, {
            executablePath: process.env.CHROME_BINARY, headless: true,
            args: ['--remote-debugging-port=0', '--no-proxy-server', '--ignore-certificate-errors',
                '--host-resolver-rules=MAP app.2000nl.app 127.0.0.1:' + port + ', MAP translate.googleapis.com 127.0.0.1:' + port + ', MAP api-free.deepl.com 127.0.0.1:' + port + ', MAP * ~NOTFOUND, EXCLUDE localhost',
                '--disable-extensions-except=' + build, '--load-extension=' + build],
        });
        const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
        const web = ctx.pages()[0];
        const helper = await ctx.newPage();
        await ctx.route(article, route => route.fulfill({ contentType: 'text/html', body: '<html lang="nl"><p>Hij kocht een nieuw boek. ' + sentence + '</p></html>' }));
        await web.goto(article);
        await helper.goto(worker.url().replace('background.js', 'html/test.html'));
        const windowId = await worker.evaluate(async () => (await chrome.windows.getCurrent()).id);
        await helper.evaluate(id => {
            const button = document.createElement('button');
            button.id = 'launch';
            button.textContent = 'Open native panel';
            button.onclick = () => chrome.sidePanel.open({ windowId: id });
            document.body.prepend(button);
        }, windowId);
        async function openPanel() {
            await helper.locator('#launch').click();
            await web.bringToFront();
            return target(profile, url => url.endsWith('/html/sidebar.html'));
        }
        let panel = await openPanel();
        async function clickSelector(selector) {
            const button = `document.querySelector(${JSON.stringify(selector)})`;
            await until(selector + ' enabled', () => panel.evaluate(`${button}?.matches(':enabled') && ${button}.checkVisibility()`));
            await panel.evaluate(`${button}.click()`);
        }
        const click = id => clickSelector('#' + id);
        const learnerAction = action => clickSelector('[data-connect-action="' + action + '"]');
        const resultIncludes = text => panel.evaluate(`document.getElementById('connect-result').textContent.includes(${JSON.stringify(text)})`);
        async function select(text) {
            await web.locator('p').evaluate((p, text) => {
                const start = p.textContent.lastIndexOf(text);
                const range = document.createRange();
                range.setStart(p.firstChild, start);
                range.setEnd(p.firstChild, start + text.length);
                getSelection().removeAllRanges();
                getSelection().addRange(range);
                document.dispatchEvent(new Event('keyup'));
            }, text);
            await until('captured selection', () => panel.evaluate(`document.getElementById('selection').textContent === ${JSON.stringify(text)}`));
        }
        await click('connect-sign-in');
        const consent = await target(profile, url => url.startsWith(origin + '/connect/authorize'));
        await consent.evaluate("document.getElementById('approve').click()");
        consent.close();
        await until('connected session', () => panel.evaluate("document.getElementById('connect-sign-in').hidden"));
        await web.bringToFront();
        await panel.evaluate("const source = document.getElementById('source-language'); source.value = 'auto'; source.dispatchEvent(new Event('change', { bubbles: true }))");
        await select(word);
        assert.equal(fixture.calls.lookup, 0);
        await click('connect-lookup');
        await until('dictionary definition', () => resultIncludes(definition));
        assert.deepEqual(fixture.actions, []);
        assert.deepEqual(fixture.collections, { reads: 0, created: 0, added: 0 });
        await clickSelector('.collection-chooser > button');
        await until('hidden shared list', () => resultIncludes('No private collections'));
        await clickSelector('.collection-chooser fieldset .text-button');
        await clickSelector('.collection-chooser fieldset .primary-button');
        await until('created empty private collection', () => resultIncludes('Collection created.'));
        assert.equal(fixture.collections.added, 0);
        await clickSelector('.collection-chooser fieldset .primary-button');
        await until('confirmed membership', () => resultIncludes('Meaning added.'));
        const href = await panel.evaluate("document.querySelector('.collection-chooser a').href");
        assert.equal(href, origin + '/?destination=statistics&view=words&goal=personal&topic=' + fixture.listId);
        assert.deepEqual(fixture.collections, { reads: 2, created: 1, added: 1 });
        assert.deepEqual(fixture.actions, []);
        await learnerAction('save');
        await until('dictionary copy', () => fixture.actions.includes('copy-to-user-dictionary'));
        await learnerAction('learn');
        await until('training start', () => fixture.actions.includes('start-learning'));
        await learnerAction('remember');
        await until('remembered review', () => fixture.actions.includes('success'));
        await learnerAction('forgot');
        await until('forgotten review confirmation', () => resultIncludes('Forgot recorded.'));
        await until('updated review capabilities', () => panel.evaluate("!!document.querySelector('[data-connect-action=remember]:enabled')"));
        panel.close();
        await worker.evaluate(id => chrome.sidePanel.close({ windowId: id }), windowId);
        await until('panel closed', () => worker.evaluate(async () => !(await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length));
        panel = await openPanel();
        await until('restored session', () => panel.evaluate("document.getElementById('connect-sign-in').hidden"));
        await select(phrase);
        assert.equal(fixture.calls.translate, 0);
        await click('connect-translate');
        await until('translated phrase', () => panel.evaluate(`document.getElementById('connect-result').textContent.includes(${JSON.stringify(translation)})`));
        assert.ok(await resultIncludes(literal));
        await click('connect-search');
        await until('dictionary example', () => resultIncludes(example));
        await click('connect-generate');
        await until('draft preview', () => resultIncludes(draftDefinition));
        assert.equal(fixture.calls.saveDraft, 0);
        await learnerAction('save');
        await until('explicit draft save confirmation', () => resultIncludes('Card saved to your dictionary.'));
        assert.equal(fixture.calls.saveDraft, 1);

        assert.equal(fixture.calls.personal, 0);
        await click('global-settings-button');
        await panel.evaluate("document.getElementById('personal-enabled').closest('details').querySelector('summary').click()");
        await click('enable-deepl');
        await panel.evaluate("document.getElementById('deepl-api-key').value = 'fixture:fx'");
        await click('save-settings');
        await until('saved provider settings', () => panel.evaluate("document.getElementById('save-settings').textContent === 'Saved!'"));
        assert.equal(fixture.partnerCalls.length, 0);
        await click('personal-enabled');
        await click('back-button');
        await until('personal provider result', () => panel.evaluate("document.getElementById('personal-providers').checkVisibility() && document.getElementById('personal-providers').textContent.includes('Personal fixture result')"));
        assert.ok(await panel.evaluate("document.getElementById('connect-panel').checkVisibility()"));
        await click('add-translation-button');
        await until('second personal block', () => fixture.calls.personal === 2);
        async function changeSecondBox(selector, value) {
            await until('second box option ' + value, () => panel.evaluate(
                `Array.from(document.querySelectorAll('.translation-box')[1].querySelector('${selector}').options).some(o => o.value === '${value}')`));
            await panel.evaluate(`(() => {
                const select = document.querySelectorAll('.translation-box')[1].querySelector('${selector}');
                select.value = '${value}';
                select.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
        }
        await changeSecondBox('.provider-select', 'deepl');
        await until('DeepL translation after choosing the provider', () => fixture.partnerCalls.length === 1);
        await changeSecondBox('.language-select', 'fr');
        await until('independent French target', () => fixture.partnerCalls.some(call => call.target === 'FR'));
        await select(word);
        await until('one translation in each personal block', () =>
            fixture.calls.personal === 3 && fixture.partnerCalls.filter(call => call.text === word && call.target === 'FR').length === 1);
        assert.equal(await panel.evaluate("document.querySelector('.translation-box .language-select').value"), 'ru');
        await until('French DeepL result', () => panel.evaluate(
            "document.querySelector('.translation-box[data-provider=deepl] .translation-text')?.textContent === 'DeepL fixture result FR'"));
        await click('global-settings-button');
        await click('connect-sign-out');
        await click('back-button');
        await until('disconnected', () => panel.evaluate("document.getElementById('connect-sign-in')?.checkVisibility()"));
        await until('revoke', () => fixture.calls.revoke === 1);
        panel.close();
        assert.deepEqual(fixture.actions, ['copy-to-user-dictionary', 'start-learning', 'success', 'fail']);
        assert.deepEqual(fixture.calls, { lookup: 7, authorize: 1, approve: 1, exchange: 1, translate: 1, revoke: 1, personal: 3, search: 1, draft: 1, saveDraft: 1 });
        console.log('PASS: PKCE login, dictionary and search, private collection creation, membership and practice link, explicit training and save, literal and contextual translation, opt-in Google and DeepL targets, disconnect.');
    } finally {
        if (ctx) await ctx.close();
        await new Promise(resolve => fixture.server.close(resolve));
        fs.rmSync(dir, { recursive: true, force: true });
        fixture.check();
    }
}

module.exports={longSentence,target,until,fixtureServer,word,article,sentence,definition,phrase,draftDefinition};
if(require.main===module)run().catch(error => { console.error(error.message); process.exitCode = 1; });
