import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [, , build, scenario] = process.argv;
const { runReaderCommand, validReaderMessage } = await import(
    pathToFileURL(path.join(build, 'readerService.js'))
);
const control = { version: 1, action: 'diagnosticLog', operation: 'start' };
const panelSender = { id: 'fixture', url: 'chrome-extension://fixture/html/sidebar.html' };
assert.ok(validReaderMessage(control, panelSender, 'fixture'));
assert.ok(!validReaderMessage(control, { ...panelSender, url: 'https://example.test/' }, 'fixture'));
assert.ok(!validReaderMessage({ ...control, text: 'extra' }, panelSender, 'fixture'));
assert.ok(!validReaderMessage({ ...control, operation: 'read' }, panelSender, 'fixture'));
const ownerId = randomUUID(),
    entryId = randomUUID(),
    listId = randomUUID();
const original = {
    version: 1,
    languageCode: 'nl',
    headword: 'huis',
    ownerId,
    sourceBinding: {
        bindingVersion: 'pontix-selection-v1',
        tabId: 1,
        frameId: 0,
        navigationId: 'doc',
        selectedText: 'het huis',
        selectionHash: 'fixture',
        contextHash: 'fixture',
        charStart: 0,
        charEnd: 8,
        source: { kind: 'text_document' },
    },
};
const panel = { id: 'fixture', url: 'chrome-extension://fixture/html/sidebar.html' };
const add = { ...original, action: 'add', entryId, learn: false };
const create = { ...original, action: 'create', definition: 'woning', notes: '' };
const fragment = { ...original, action: 'createFragment', example: 'Dat is mijn huis.' };
const withTranslation = {
    ...original,
    action: 'createFragment',
    translation: { languageCode: 'ru', text: 'дом' },
};
const draft = {
    ownerId,
    languageCode: 'nl',
    headword: 'huis',
    definition: 'woning',
    candidateId: randomUUID(),
    draftSetId: randomUUID(),
    revision: 1,
    notes: '',
    example: '',
    partOfSpeech: '',
    model: 'fixture',
    provider: 'fixture',
    promptVersion: '',
    contentFingerprint: '',
};
const generated = { ...original, action: 'generated', draft };
const translate = {
    version: 1,
    action: 'translate',
    languageCode: 'nl',
    target: 'en',
    provider: 'memory',
    text: 'huis',
};
const isValid = (m, s = panel) => validReaderMessage(m, s, panel.id);
const response = (payload, status = 200) => ({ ok: status === 200, status, json: async () => payload });
const writes = [];
let present = false,
    member = false,
    relation = 'exact',
    shared = false,
    lookupCount = 0,
    mode = '';
const session = { user: { id: ownerId }, access_token: randomUUID() };
const stored = { pontix2000nlConnectSession: session };
const storage = {
    get: async (k) => ({ [k]: stored[k] }),
    set: async (values) => Object.assign(stored, values),
};
const params = {
    storage,
    isCurrentBinding: async () => true,
    fetchImpl: async (url, init) => {
        const { origin, pathname } = new URL(url);
        assert.equal(origin, 'https://app.2000nl.app');
        assert.ok(init.headers.Authorization === 'Bearer ' + session.access_token);
        const body = init.body && JSON.parse(init.body);
        if (pathname.endsWith('/entries/' + entryId)) {
            assert.equal(init.method, 'GET');
            return response({
                item: {
                    entry: {
                        id: entryId,
                        languageCode: 'nl',
                        headword: 'huis',
                        raw: { secret: true },
                        content: { summary: { definition: 'woning' } },
                    },
                },
            });
        }
        if (pathname.endsWith('/lookup')) {
            lookupCount++;
            assert.ok(body.query === original.headword && !body.contextText && !body.includeTranslations);
            if (mode === 'offline') return response({}, 503);
            if (mode === 'invalid') return response({ items: [{}] });
            if (mode === 'race' && lookupCount === 2) present = true;
            return response({
                items: present
                    ? [
                          {
                              entry: {
                                  id: entryId,
                                  languageCode: 'nl',
                                  headword: relation === 'similar' ? ' HUIS ' : 'huis',
                              },
                              availableActions: ['add-to-list', 'copy-to-user-dictionary'],
                              match: { relation },
                              listMemberships: member ? [{ id: listId, kind: 'user' }] : [],
                          },
                      ]
                    : [],
            });
        }
        if (pathname.endsWith('/collections'))
            return response({
                revision: 1,
                nextCursor: null,
                collections: [
                    {
                        id: listId,
                        name: 'Из Pontix · NL',
                        ownership: 'owned',
                        isShared: shared,
                        itemCount: member ? 1 : 0,
                    },
                ],
            });
        if (pathname.endsWith('/generated-entry')) {
            assert.equal(body.candidateId, draft.candidateId);
            writes.push('generated');
            present = true;
            return response({ ok: true, entryId });
        }
        assert.ok(pathname.endsWith('/actions'));
        writes.push(body.action);
        if (body.action === 'create-user-entry') {
            assert.equal(present, false);
            if (scenario === 'fragment' || scenario === 'withTranslation') {
                const fields =
                    scenario === 'fragment'
                        ? { example: { source: fragment.example } }
                        : { translation: withTranslation.translation };
                assert.deepEqual(body.entry, { languageCode: 'nl', headword: 'huis', ...fields });
            }
            present = true;
            return response({ ok: true, action: body.action, entryId });
        }
        assert.deepEqual(body, { action: 'add-to-list', entryId, listId });
        assert.ok(present && !member && !shared);
        member = true;
        return response({ ok: true, action: body.action, entryId, listId });
    },
};
const run = (m) => runReaderCommand(params, m);
switch (scenario) {
    case 'reader-access': {
        const input = { version: 1, action: 'readerAccess', ownerId };
        assert.ok(isValid(input));
        for (const patch of [{ ownerId: '' }, { languageCode: 'ru' }, { text: 'test' }, { url: 'https://example.test' }])
            assert.ok(!isValid({ ...input, ...patch }));
        assert.ok(!isValid(input, { ...panel, url: 'https://example.test/' }));
        let calls = 0;
        const request = (payload, status, message = input) => runReaderCommand({
            ...params,
            fetchImpl: async (url, init) => {
                calls++;
                assert.equal(url, 'https://app.2000nl.app/api/platform/v1/reader-access');
                assert.equal(init.method, 'GET');
                assert.equal(init.cache, 'no-store');
                assert.equal(init.redirect, 'error');
                assert.equal(init.headers.Authorization, 'Bearer ' + session.access_token);
                assert.equal(init.body, undefined);
                return response(payload, status);
            },
        }, message);
        const free = { commercialEnabled: true, contextTranslation: 'premium_required',
            readerDiscussion: 'allowance_exhausted', aiRepliesRemaining: 0 };
        assert.ok(!(await request(free, 200, { ...input, ownerId: randomUUID() })).success);
        assert.equal(calls, 0);
        for (const data of [free, { ...free, alignmentWordLimit: 60 }, { ...free, alignmentWordLimit: 100 }, { ...free, contextTranslation: 'allowed', readerDiscussion: 'allowed', aiRepliesRemaining: 2 },
            { commercialEnabled: false, contextTranslation: 'allowed', readerDiscussion: 'allowed', aiRepliesRemaining: null }]) {
            assert.deepEqual(await request({ ...data, extra: true }), { success: true, result: data });
        }
        for (const data of [{}, { ...free, commercialEnabled: false }, { ...free, contextTranslation: 'other' },
            { ...free, aiRepliesRemaining: -1 }, { ...free, readerDiscussion: true }])
            assert.deepEqual(await request(data), { success: false, error: 'access_unavailable' });
        for (const status of [401, 403, 429, 503])
            assert.deepEqual(await request({ error: 'access_unavailable' }, status),
                { success: false, status, error: 'access_unavailable' });
        break;
    }
    case 'discussion': {
        const fixture = { version: 1, action: 'readerDiscussion', ownerId, text: 'het',
            context: 'het en het', start: 7, target: 'ru', question: 'Зачем?', explanation: '',
            translation: 'артикль', history: [{ question: 'Что?', answer: 'Артикль.' }] };
        assert.ok(isValid(fixture));
        assert.ok(!isValid(fixture, { ...panel, url: 'https://example.test/' }));
        for (const patch of [{ url: 'private' }, { ownerId: '' }, { start: 1 }, { target: 'auto' },
            { history: [{ role: 'system' }] }, { history: Array(5).fill(fixture.history[0]) },
            { languageCode: 'ru' }, { question: '  ' }, { question: 'x'.repeat(601) }])
            assert.ok(!isValid({ ...fixture, ...patch }));
        let calls = 0;
        const ask = (m) => runReaderCommand({ ...params, fetchImpl: async (url, init) => {
            calls++;
            assert.equal(url, 'https://app.2000nl.app/api/platform/v1/reader-discussion');
            assert.equal(init.redirect, 'error');
            assert.ok(init.headers.Authorization === 'Bearer ' + session.access_token);
            const { ownerId: _, action, version, ...body } = fixture;
            assert.deepEqual(JSON.parse(init.body), body);
            return response({ message: calls === 1 ? 'Ответ' : 'x'.repeat(1201), extra: 'private' });
        } }, m);
        assert.equal((await ask({ ...fixture, ownerId: randomUUID() })).error, '2000nl_session_changed');
        assert.equal(calls, 0);
        assert.deepEqual(await ask(fixture), { success: true, result: { message: 'Ответ' } });
        assert.equal((await ask(fixture)).error, 'invalid_reply');
        assert.equal(writes.length, 0);
        break;
    }
    case 'sender': {
        for (const m of [add, create, generated, translate, fragment, withTranslation]) {
            assert.ok(isValid(m));
            for (const who of [
                { ...panel, id: 'other' },
                { ...panel, frameId: 1 },
                { ...panel, url: 'https://example.test/' },
            ])
                assert.equal(isValid(m, who), false);
            assert.equal(isValid({ ...m, url: 'https://example.test' }), false);
            assert.equal(isValid({ ...m, action: [m.action] }), false);
        }
        assert.equal(isValid({ ...generated, draft: { ...draft, ownerId: 'another' } }), false);
        assert.equal(isValid({ ...translate, provider: 'other' }), false);
        break;
    }
    case 'senses': {
        const input = {
            version: 1,
            action: 'meaningTranslation',
            ownerId,
            entryId,
            target: 'ru',
            observeOnly: true,
        };
        assert.ok(isValid(input));
        for (const patch of [
            { observeOnly: undefined },
            { entryId: 'bogus' },
            { target: 'en-US' },
            { text: 'test' },
            { languageCode: 'nl' },
        ])
            assert.equal(isValid({ ...input, ...patch }), false);
        const lookup = {
            version: 1,
            action: 'readingLookup',
            ownerId,
            languageCode: 'nl',
            text: 'huis',
            context: 'Het huis.',
            target: 'ru',
        };
        assert.ok(isValid(lookup));
        assert.equal(isValid({ ...lookup, target: '!' }), false);
        const lookupItems = await runReaderCommand(
            {
                ...params,
                fetchImpl: async () =>
                    response({
                        items: [
                            {
                                entry: {
                                    id: entryId,
                                    languageCode: 'nl',
                                    headword: 'huis',
                                    content: {
                                        meanings: [
                                            { translations: { en: ['house'], ru: ['дом', 'здание'] } },
                                        ],
                                        summary: { definition: 'woning', definitionTranslation: 'house' },
                                    },
                                },
                                translation: { status: 'not_available', targetLanguageCode: 'ru' },
                                match: { relation: 'exact' },
                                availableActions: ['add-to-list'],
                            },
                        ],
                    }),
            },
            lookup,
        );
        const [item] = lookupItems.result.items;
        assert.equal(item.definitionLanguage, 'en');
        assert.equal(item.accountLanguage, 'ru');
        assert.equal(item.translationLanguage, '');
        assert.equal(item.nativeTranslation, 'дом; здание');
        let calls = 0;
        const fetchImpl = async (url, init) => {
            calls++;
            assert.equal(url, 'https://app.2000nl.app/api/platform/v1/translation');
            assert.deepEqual(JSON.parse(init.body), { entryId, targetLang: 'ru', observeOnly: true });
            return response({
                entryId,
                targetLang: calls === 1 ? 'de' : 'ru',
                status: 'ready',
                overlay: { headword: 'дом', meanings: [{ definition: 'жилище' }], raw: 'ignored' },
            });
        };
        assert.equal(
            (await runReaderCommand({ ...params, fetchImpl }, { ...input, ownerId: randomUUID() })).success,
            false,
        );
        assert.equal(calls, 0);
        assert.equal((await runReaderCommand({ ...params, fetchImpl }, input)).error, 'wrong_translation');
        assert.deepEqual((await runReaderCommand({ ...params, fetchImpl }, input)).result, {
            status: 'ready',
            label: 'дом',
            description: 'жилище',
        });

        // The plain article language and locale-tagged overlay are independent.
        assert.equal(item.label, 'дом; здание');
        assert.equal(item.description, '');
        const meaning = {
            entry: {
                id: entryId,
                languageCode: 'nl',
                headword: 'koffie',
                content: {
                    headwordTranslation: 'кофе',
                    summary: {
                        definition: 'Drank',
                        definitionTranslation: 'Напиток',
                        example: 'Zwarte koffie.',
                        exampleTranslation: 'Чёрный кофе.',
                    },
                },
            },
            translation: { status: 'ready', targetLanguageCode: 'ru' },
            match: { relation: 'exact' },
            availableActions: ['add-to-list'],
            listMemberships: [{ kind: 'user', id: listId }],
        };
        let requestCount = 0;
        const coffeeParams = {
            ...params,
            fetchImpl: async (url, init) => {
                if (url.includes('/collections?')) return params.fetchImpl(url, init);
                assert.ok(url.endsWith('/lookup'));
                const { query } = JSON.parse(init.body);
                requestCount++;
                return response({ items: query === 'koffie' ? [meaning] : [] });
            },
        };
        const coffee = await runReaderCommand(coffeeParams, { ...lookup, text: 'koffi' });
        assert.equal(requestCount, 2);
        const [word] = coffee.result.items;
        assert.equal(word.headword, 'koffie');
        assert.ok(word.suggestedForm && word.already);
        assert.equal(word.listName, 'Из Pontix · NL');
        assert.equal(word.label, 'кофе');
        assert.equal(word.description, 'Напиток');
        assert.equal(word.exampleTranslation, 'Чёрный кофе.');
        meaning.listMemberships[0].id = randomUUID();
        const repeat = await runReaderCommand(coffeeParams, { ...lookup, text: 'koffi' });
        assert.equal(repeat.result.items[0].already, false);
        const article = { ...original, action: 'articleDraft', target: 'ru', context: 'Het huis.' };
        assert.equal(
            (await runReaderCommand(coffeeParams, { ...article, headword: 'koffi' })).error,
            'existing_entry',
        );
        assert.ok(isValid(article));
        for (const patch of [
            { target: 'auto' },
            { languageCode: 'auto' },
            { context: '' },
            { sourceBinding: null },
            { learn: true },
        ])
            assert.equal(isValid({ ...article, ...patch }), false);
        const overlay = { headword: 'дом', meanings: [{ definition: 'жилище', examples: ['Вот дом.'] }] };
        let draftCalls = 0,
            createCalls = 0;
        const articleParams = {
            ...params,
            fetchImpl: async (url, init) => {
                const body = init.body && JSON.parse(init.body);
                if (url.endsWith('/reader-access')) return response({ commercialEnabled: true,
                    contextTranslation: 'allowed', readerDiscussion: 'allowed', aiRepliesRemaining: null });
                if (url.endsWith('/generated-entry/draft')) {
                    assert.deepEqual(body, {
                        clickedForm: 'huis',
                        languageCode: 'nl',
                        contextText: article.context,
                    });
                    draftCalls++;
                    return response({
                        ok: true,
                        draft: {
                            draftSetId: draft.draftSetId,
                            candidateId: draft.candidateId,
                            revision: 1,
                            languageCode: 'nl',
                            item: {
                                entry: {
                                    headword: 'huis',
                                    content: {
                                        headword: 'huis',
                                        summary: { definition: 'woning', example: 'Dit is een huis.' },
                                    },
                                },
                            },
                        },
                    });
                }
                if (url.endsWith('/translation')) {
                    assert.equal(body.targetLang, 'ru');
                    if (body.item) {
                        assert.deepEqual(body.item.entry.content.sections, [
                            { kind: 'meaning', text: 'woning' },
                            { kind: 'example', text: 'Dit is een huis.' },
                        ]);
                        assert.ok(!body.contextText);
                    } else {
                        assert.deepEqual(body, { entryId, targetLang: 'ru', observeOnly: true });
                    }
                    return response({
                        entryId: body.entryId || null,
                        targetLang: 'ru',
                        status: 'ready',
                        overlay,
                    });
                }
                if (url.endsWith('/generated-entry')) {
                    createCalls++;
                    assert.deepEqual(body.draftTranslation, { status: 'ready', targetLang: 'ru', overlay });
                    assert.equal(body.item.entry.content.summary.definition, 'woning');
                    assert.ok(!body.contextText && !body.sourceBinding);
                }
                if (url.endsWith('/actions') && !mode) return response({}, 503);
                return params.fetchImpl(url, init);
            },
        };
        const denied = async (path, status) => {
            const error = status === 403 ? 'premium_required' : 'access_unavailable';
            const restricted = await runReaderCommand({
                ...articleParams,
                fetchImpl: async (url, init) => {
                    if (url.endsWith(path)) {
                        if (path === '/reader-access' && status === 403)
                            return response({ commercialEnabled: true, contextTranslation: 'premium_required',
                                readerDiscussion: 'allowed', aiRepliesRemaining: 2 });
                        return response({ error }, status);
                    }
                    return articleParams.fetchImpl(url, init);
                },
            }, article);
            assert.deepEqual(restricted, { success: false, error, status });
        };
        for (const status of [403, 503]) {
            await denied('/reader-access', status);
            await denied('/generated-entry/draft', status);
        }
        assert.equal(draftCalls, 0);
        for (const status of [403, 503]) await denied('/translation', status);
        assert.equal(draftCalls, 2);
        draftCalls = 0;
        const preview = await runReaderCommand(articleParams, article);
        assert.ok(preview.success);
        assert.equal(draftCalls, 1);
        assert.equal(createCalls, 0);
        assert.equal(writes.length, 0);
        assert.equal(preview.result.item.exampleTranslation, 'Вот дом.');
        assert.equal(preview.result.item.description, 'жилище');
        const verifiedDraft = preview.result.draft;
        const save = { ...generated, draft: verifiedDraft };
        assert.ok(isValid(save));
        for (const bad of [
            { target: 'nl' },
            { target: 'auto' },
            { extra: 'secret' },
            { description: 'x'.repeat(8001) },
            { exampleTranslation: null },
        ])
            assert.equal(
                isValid({
                    ...save,
                    draft: { ...verifiedDraft, localizedDraft: { ...verifiedDraft.localizedDraft, ...bad } },
                }),
                false,
            );
        assert.equal(
            (await runReaderCommand({ ...articleParams, isCurrentBinding: async () => false }, save)).error,
            'stale_selection',
        );
        const partial = await runReaderCommand(articleParams, save);
        assert.equal(partial.error, 'created_not_collected');
        assert.equal(partial.entryId, entryId);
        assert.equal(createCalls, 1);
        mode = 'complete';
        assert.equal((await runReaderCommand(articleParams, save)).error, 'existing_entry');
        assert.ok((await runReaderCommand(articleParams, add)).success);
        assert.equal(createCalls, 1);
        const recent = { version: 1, action: 'recent', ownerId, languageCode: 'nl', entryId, target: 'ru' };
        assert.ok(isValid(recent));
        assert.equal(isValid({ ...recent, target: 'auto' }), false);
        const receipt = await runReaderCommand(articleParams, recent);
        assert.equal(receipt.result.entryId, entryId);
        assert.equal(receipt.result.label, 'дом');
        assert.equal(receipt.result.definition, 'woning');
        assert.equal(receipt.result.description, 'жилище');
        assert.equal(receipt.result.exampleTranslation, 'Вот дом.');
        assert.deepEqual(writes, ['generated', 'add-to-list']);

        // A pasted fragment has no document binding. Its dedicated port must
        // reject all additions that were not issued for this exact input.
        const { connectManual } = await import(pathToFileURL(path.join(build, 'readerManual.js')));
        const sender = { ...panel, documentId: randomUUID() };
        let time = 0;
        const actualContext = {
            contextType: 'SIDE_PANEL',
            documentUrl: sender.url,
            documentId: sender.documentId,
        };
        function openPort(who = sender, context = actualContext) {
            let onMessage,
                onChanged,
                reply,
                requestId = 0,
                disconnected = false;
            const port = {
                sender: who,
                disconnect() {
                    disconnected = true;
                },
                onMessage: {
                    addListener: (fn) => {
                        onMessage = fn;
                    },
                },
                onDisconnect: {
                    addListener: (fn) => {
                        port.close = fn;
                    },
                },
                postMessage(packet) {
                    reply = structuredClone(packet.reply);
                },
            };
            const browser = {
                storage: {
                    local: storage,
                    onChanged: {
                        addListener: (fn) => {
                            onChanged = fn;
                        },
                        removeListener: () => {
                            onChanged = null;
                        },
                    },
                },
                runtime: { id: panel.id, getContexts: async () => [context] },
            };
            connectManual(
                browser,
                port,
                async (url, init) => {
                    const body = init.body && JSON.parse(init.body);
                    assert.ok(!body?.sourceBinding && !body?.sourceContext && !body?.source);
                    if (url.endsWith('/lookup') && body.includeTranslations) {
                        assert.equal(body.query, 'huis');
                        assert.equal(body.contextText, 'huis.');
                        return response({
                            items: present
                                ? [
                                      {
                                          entry: { id: entryId, languageCode: 'nl', headword: 'huis' },
                                          match: { relation: 'exact' },
                                          availableActions: ['add-to-list'],
                                      },
                                  ]
                                : [],
                        });
                    }
                    if (url.endsWith('/draft')) {
                        assert.equal(body.contextText, 'huis.');
                        return response({
                            draft: {
                                draftSetId: draft.draftSetId,
                                candidateId: draft.candidateId,
                                revision: 1,
                                languageCode: 'nl',
                                item: {
                                    entry: {
                                        headword: 'huis',
                                        content: {
                                            headword: 'huis',
                                            summary: { definition: 'woning', example: 'Dit is een huis.' },
                                        },
                                    },
                                },
                            },
                        });
                    }
                    return articleParams.fetchImpl(url, init);
                },
                () => time,
            );
            return {
                disconnected: () => disconnected,
                async send(message) {
                    reply = null;
                    await onMessage({ ...message, requestId: ++requestId });
                    return reply;
                },
                close: () => port.close(),
                changeUser: () =>
                    onChanged(
                        { pontix2000nlConnectSession: { newValue: { user: { id: randomUUID() } } } },
                        'local',
                    ),
            };
        }
        for (const patch of [
            { id: 'wrong' },
            { documentId: '' },
            { url: 'about:blank' },
            { tab: { id: 1 } },
            { frameId: 2 },
        ]) {
            const bad = openPort({ ...sender, ...patch });
            assert.equal(bad.disconnected(), true);
        }
        const manualLookup = { ...lookup, context: 'huis.' };
        const manualAdd = {
            version: 1,
            action: 'add',
            ownerId,
            languageCode: 'nl',
            headword: 'huis',
            entryId,
            learn: false,
        };
        const manualDraft = {
            version: 1,
            action: 'articleDraft',
            ownerId,
            languageCode: 'nl',
            headword: 'huis',
            target: 'ru',
            context: 'huis.',
        };
        const tab = openPort(sender, { ...actualContext, contextType: 'TAB' });
        assert.equal((await tab.send(manualLookup)).error, 'manual_expired');
        assert.equal(tab.disconnected(), true);
        const mismatched = openPort(sender, { ...actualContext, documentId: randomUUID() });
        assert.equal((await mismatched.send(manualLookup)).error, 'manual_expired');
        // In the native side panel sender.documentId may be absent. Its
        // original browser context must not be substituted by a later panel.
        const initial = { ...actualContext };
        const native = openPort(panel, initial);
        try {
            assert.ok((await native.send(manualLookup)).success);
            initial.documentId = randomUUID();
            assert.equal((await native.send(manualAdd)).error, 'manual_expired');
        } finally {
            native.close();
        }
        const manual = openPort();
        try {
            assert.equal(isValid({ ...manualAdd, sourceBinding: { manual: true } }), false);
            assert.equal((await manual.send(manualAdd)).error, 'invalid_command');
            assert.equal((await manual.send(manualDraft)).error, 'invalid_command');
            assert.equal((await manual.send({ ...manualLookup, context: 'other' })).error, 'invalid_command');
            assert.ok((await manual.send(manualLookup)).success);
            assert.equal((await manual.send(manualDraft)).error, 'invalid_command');
            for (const patch of [
                { learn: true },
                { entryId: randomUUID() },
                { headword: 'other' },
                { languageCode: 'en' },
                { sourceBinding: original.sourceBinding },
                { action: 'grade' },
                { ownerId: randomUUID() },
                { listId },
            ]) {
                assert.equal((await manual.send({ ...manualAdd, ...patch })).error, 'invalid_command');
            }
            assert.equal(
                (await manual.send({ ...manualLookup, text: 'bank', context: 'bank' })).error,
                'invalid_command',
            );
            assert.equal((await manual.send({ ...input, entryId: randomUUID() })).error, 'invalid_command');
            assert.equal((await manual.send({ ...input, target: 'en' })).error, 'invalid_command');
            assert.ok((await manual.send(input)).success);
            assert.ok((await manual.send(manualAdd)).result.already);
            manual.changeUser();
            assert.ok(manual.disconnected());
        } finally {
            manual.close();
        }
        const expired = openPort();
        try {
            assert.ok((await expired.send(manualLookup)).success);
            time += 301000;
            assert.equal((await expired.send(manualAdd)).error, 'manual_expired');
            assert.equal(expired.disconnected(), true);
        } finally {
            expired.close();
        }
        member = present = false;
        const fresh = openPort();
        try {
            assert.ok((await fresh.send(manualLookup)).success);
            const generatedPreview = await fresh.send(manualDraft);
            assert.ok(generatedPreview.success);
            const issuedDraft = generatedPreview.result.draft;
            const confirm = {
                version: 1,
                ownerId,
                languageCode: 'nl',
                action: 'generated',
                headword: 'huis',
                draft: issuedDraft,
            };
            assert.equal(
                (await fresh.send({ ...confirm, draft: { ...issuedDraft, definition: 'unverified' } })).error,
                'invalid_command',
            );
            assert.ok((await fresh.send(confirm)).result.created);
            assert.equal((await fresh.send(confirm)).error, 'invalid_command');
            assert.deepEqual(writes, ['generated', 'add-to-list', 'generated', 'add-to-list']);
        } finally {
            fresh.close();
        }
        break;
    }
    case 'access': {
        const { validCalibreSelection, receiveCalibreSelection } = await import(
            pathToFileURL(path.join(build, 'calibreSelection.js'))
        );
        const bookSender = {
            id: 'reader',
            tab: { active: true, id: 15 },
            frameId: 1,
            documentId: 'book',
            url: 'about:srcdoc',
            origin: 'null',
        };
        const bookMessage = {
            version: 1,
            languageCode: 'nl',
            navigationId: 'a'.repeat(32),
            tooLong: false,
            selectedText: 'boek',
            sentence: 'Een boek.',
            start: 4,
        };
        assert.ok(validCalibreSelection(bookSender, 'reader', bookMessage));
        for (const patch of [
            { id: 'other' },
            { frameId: 0 },
            { tab: { active: false, id: 15 } },
            { origin: 'https://test.invalid' },
            { documentId: undefined },
            { url: 'about:blank' },
        ])
            assert.equal(validCalibreSelection({ ...bookSender, ...patch }, 'reader', bookMessage), false);
        for (const patch of [
            { action: 'accountPhrase' },
            { start: 1 },
            { navigationId: 'bad' },
            { tooLong: true },
            { sentence: ' '.repeat(4001) },
            { selectedText: '' },
        ])
            assert.equal(validCalibreSelection(bookSender, 'reader', { ...bookMessage, ...patch }), false);
        const bookWrites = [];
        let owner = null,
            current = true;
        const browser = {
            runtime: { id: 'reader' },
            storage: { session: { set: (value) => bookWrites.push(value) } },
            tabs: {
                sendMessage: async (id, request, options) => {
                    assert.equal(id, 15);
                    if (options.frameId === 0) return owner;
                    assert.equal(options.documentId, bookSender.documentId);
                    assert.equal(request.navigationId, bookMessage.navigationId);
                    return { current };
                },
            },
        };
        await receiveCalibreSelection(browser, bookSender, bookMessage);
        owner = { origin: 'https://book.test' };
        current = false;
        await receiveCalibreSelection(browser, bookSender, bookMessage);
        assert.equal(bookWrites.length, 0);
        current = true;
        await receiveCalibreSelection(browser, bookSender, bookMessage);
        assert.equal(bookWrites[0].sidePanel_textSelected.sourceBinding.source.kind, 'text_document');

        const { accessScope, selectionLanguage, translateForReader } = await import(
            pathToFileURL(path.join(build, 'html', 'readingAccess.js'))
        );
        const selection = {
            url: 'https://book.test/path',
            selectedText: 'huis',
            sentence: 'Het huis staat hier.',
        };
        const guest = {
            version: 1,
            action: 'basicTranslation',
            languageCode: 'auto',
            text: selection.selectedText,
            target: 'en',
        };
        const platform = { ...guest, action: 'accountTranslation', ownerId, context: selection.sentence };
        const { target, ...lookup } = { ...platform, action: 'readingLookup' };
        for (const m of [guest, platform, lookup]) {
            assert.ok(isValid(m));
            assert.ok(!isValid(m, { ...panel, url: selection.url }));
            for (const patch of [
                { languageCode: 'unknown' },
                { provider: 'google' },
                { text: '' },
                { text: 'a'.repeat(2001) },
                { url: selection.url },
            ])
                assert.ok(!isValid({ ...m, ...patch }));
        }
        for (const m of [
            { ...guest, ownerId },
            { ...guest, context: 'x' },
            { ...guest, target: 'auto' },
            { ...platform, ownerId: '' },
            { ...platform, context: 'a'.repeat(4001) },
            { ...lookup, target: 'auto' },
        ])
            assert.ok(!isValid(m));
        let sent = 0;
        const simple = await runReaderCommand(
            {
                storage: { get: async () => assert.fail('guest requested credentials') },
                fetchImpl: async (url, init) => {
                    const u = new URL(url);
                    assert.equal(u.origin, 'https://translate.googleapis.com');
                    assert.deepEqual(Object.fromEntries(u.searchParams), {
                        client: 'gtx',
                        sl: 'auto',
                        tl: 'en',
                        dt: 't',
                        q: selection.selectedText,
                    });
                    assert.equal(init.credentials, 'omit');
                    assert.equal(init.referrerPolicy, 'no-referrer');
                    assert.ok(!init.headers && !init.body);
                    sent++;
                    return response([[['synthetic']]]);
                },
            },
            guest,
        );
        assert.equal(sent, 1);
        assert.equal(simple.result.translatedText, 'synthetic');
        for (const message of [platform, lookup])
            assert.equal((await run({ ...message, ownerId: randomUUID() })).error, '2000nl_session_changed');
        const { phraseInput, loadAligned, sentenceSelection, readingLanguages } = await import(
            pathToFileURL(path.join(build, 'html', 'readingAccess.js'))
        );
        const repeat = { selectedText: 'het', sentence: 'het en het', sourceBinding: { charStart: 7 } };
        assert.equal(sentenceSelection({ selectedText: 'huis' }), null);
        assert.equal(sentenceSelection({ ...selection, sentence: 'huis.' }), null);
        assert.equal(sentenceSelection({ ...selection, sentence: 'Other context.' }), null);
        assert.equal(sentenceSelection({ ...selection, sentence: 'huis '.repeat(401) }), null);
        assert.equal(sentenceSelection({ ...selection, sentence: 'huis '.repeat(25) }).plainOnly, false);
        assert.equal(sentenceSelection({ ...selection, sentence: 'huis '.repeat(26) }).plainOnly, true);
        assert.deepEqual(phraseInput(sentenceSelection(repeat)), {
            text: repeat.sentence,
            context: repeat.sentence,
            start: 0,
        });
        const input = phraseInput(repeat);
        assert.equal(input.start, 7);
        assert.deepEqual(phraseInput({ ...repeat, sourceBinding: null }), {
            text: 'het',
            context: 'het',
            start: 0,
        });
        const five = ['ru', 'en', 'de', 'fr', 'nl'];
        const available = Object.fromEntries(five.map((code) => [code, code]));
        const saved = readingLanguages({ targets: [...five, 'ru', 'bad'], favorites: ['ru'] }, available);
        assert.deepEqual(saved, { targets: five.slice(0, 4), favorites: five });
        assert.deepEqual(readingLanguages(saved, available), saved);
        const overflow = await loadAligned({
            reader: () => assert.fail('Overlong target lists must not create another request'),
            selection: repeat, ownerId, targets: five, current: () => true,
        });
        assert.equal(overflow.error, 'invalid_targets');
        const rich = { version: 1, action: 'accountPhrase', ownerId, ...input, targets: saved.targets };
        assert.ok(!isValid({ ...rich, targets: five }));
        assert.ok(isValid(rich));
        for (const n of [26, 60, 100, 101]) {
            const text = Array(n).fill('test').join(' ');
            assert.equal(isValid({ ...rich, start: 0, text, context: text }), n <= 100);
        }
        for (const patch of [
            { ownerId: '' },
            { languageCode: 'nl' },
            { start: 1 },
            { targets: ['ru', 'ru'] },
            { provider: 'openai' },
            { question: 'foo' },
        ])
            assert.ok(!isValid({ ...rich, ...patch }));
        assert.equal((await run({ ...rich, ownerId: randomUUID() })).error, '2000nl_session_changed');
        let idx = 0;
        const alignedParams = {
            ...params,
            fetchImpl: async (url, init) => {
                idx++;
                assert.equal(new URL(url).pathname, '/api/platform/v1/text-translation');
                assert.ok(init.headers.Authorization === 'Bearer ' + session.access_token);
                const payload = JSON.parse(init.body);
                assert.deepEqual(payload, {
                    format: 'reader-v1',
                    purpose: 'pontix-phrase',
                    text: 'het',
                    contextText: repeat.sentence,
                    start: 7,
                    targets: rich.targets,
                    targetLanguageCode: rich.targets[0],
                });
                return response({
                    format: 'reader-v1',
                    status: 'ready',
                    source: 'nl',
                    translations: rich.targets.map((target) => ({
                        target,
                        segments: [{ text: 'test', ids: [idx - 1] }],
                        glosses: ['test'],
                        note: '',
                    })),
                });
            },
        };
        const execute = (action, fields) =>
            runReaderCommand(alignedParams, { version: 1, action, ...fields });
        const aligned = await loadAligned({
            reader: execute,
            selection: repeat,
            ownerId,
            targets: rich.targets,
            current: () => true,
        });
        assert.equal(aligned.result.translations.length, 4);
        assert.equal(idx, 1);
        assert.equal((await runReaderCommand(alignedParams, rich)).error, 'invalid_alignment');
        const oldReply = (extra) =>
            runReaderCommand(
                {
                    ...params,
                    fetchImpl: async () =>
                        response({
                            status: 'ready',
                            targetLanguageCode: 'ru',
                            translatedText: 'result',
                            translationPolicyVersion: 'platform-text-translation-v3',
                            ...extra,
                        }),
                },
                rich,
            );
        assert.equal((await oldReply({})).result.translatedText, 'result');
        assert.equal(
            (await oldReply({ literalTranslatedText: 'literal' })).result.literalTranslatedText,
            'literal',
        );
        for (const patch of [
            { format: 'reader-v1' },
            { targetLanguageCode: 'en' },
            { translatedText: '' },
            { translationPolicyVersion: 'wrong' },
        ])
            assert.equal((await oldReply(patch)).error, 'invalid_alignment');
        const queries = [];
        const forms = await runReaderCommand(
            {
                ...params,
                fetchImpl: async (url, init) => {
                    assert.ok(new URL(url).pathname.endsWith('/lookup'));
                    const { query, contextText } = JSON.parse(init.body);
                    queries.push(query);
                    assert.equal(contextText, selection.sentence);
                    return response({
                        items: [
                            {
                                entry: { id: entryId, languageCode: 'nl', headword: 'huis' },
                                availableActions: ['add-to-list'],
                                match: { relation: query === 'huis' ? 'exact' : 'inflection' },
                            },
                        ],
                    });
                },
            },
            { ...lookup, text: 'huizen' },
        );
        assert.deepEqual(queries, ['huizen', 'huis']);
        assert.deepEqual(
            forms.result.items.filter((i) => i.canCollect).map((i) => i.entryId),
            [entryId],
        );
        const scope = (patch = {}, account = {}) => accessScope({ ...selection, ...patch }, account)?.key;
        assert.notEqual(scope({ calibre: true }), scope());
        assert.equal(scope(), scope({ url: 'https://book.test/other' }));
        for (const url of ['http://book.test', 'https://book.test:8443', 'https://other.book.test'])
            assert.notEqual(scope(), scope({ url }));
        for (const patch of [
            { manual: true },
            { explicitExcerpt: true },
            { url: 'file:///test' },
            { url: 'x' },
        ])
            assert.equal(scope(patch), undefined);
        const account = { connected: true, user: { id: ownerId } };
        assert.notEqual(scope(), scope({}, account));
        assert.notEqual(accessScope(selection, account, false).key, scope({}, account));
        assert.notEqual(scope({}, account), scope({}, { connected: true, user: { id: randomUUID() } }));
        const detector = async (text) => ({
            isReliable: true,
            languages: [{ language: text === selection.sentence ? 'nl' : 'en', percentage: 93 }],
        });
        assert.equal(await selectionLanguage(selection, detector), 'nl');
        assert.equal(
            await selectionLanguage({ ...selection, selectedText: 'three significant words' }, detector),
            'en',
        );
        assert.equal(
            await selectionLanguage(selection, async () => {
                throw new Error();
            }),
            'auto',
        );
        const requests = [];
        const args = {
            reader: async (action, fields) => {
                requests.push({ version: 1, action, ...fields });
                return { success: false, status: 401 };
            },
            selection,
            languageCode: 'auto',
            target,
            current: () => true,
        };
        await translateForReader(args);
        await translateForReader({ ...args, ownerId });
        await translateForReader({ ...args, ownerId, current: () => false });
        assert.deepEqual(requests, [guest, platform]);
        assert.equal(writes.length, 0);
        break;
    }
    case 'phrase': {
        const input = {
            version: 1,
            action: 'phrase',
            text: 'hun adres',
            context: 'hun adres en hun adres',
            start: 13,
            targets: ['ru', 'en'],
        };
        assert.ok(isValid(input));
        for (const patch of [
            { start: 1 },
            { start: -1 },
            { source: 'nl' },
            { languageCode: 'nl' },
            { provider: 'google' },
            { targets: [] },
            { targets: ['en', 'en'] },
            { targets: ['en', 'ru', 'nl', 'de', 'sv'] },
            { targets: ['en', null] },
            { targets: ['en', 'en-US'] },
            { text: ' '.repeat(2) },
            { context: 'x'.repeat(4001) },
            { text: 'w '.repeat(26), context: 'w '.repeat(26), start: 0 },
        ])
            assert.equal(isValid({ ...input, ...patch }), false);
        assert.equal(isValid(input, { ...panel, url: 'https://example.test/' }), false);
        assert.equal((await run(input)).error, 'missing_key');
        const ok = {
            source: 'nl',
            translations: [
                {
                    target: 'ru',
                    segments: [
                        { text: 'их ', ids: [0] },
                        { text: 'адрес', ids: [1] },
                    ],
                    glosses: ['их', 'адрес'],
                    note: '',
                },
                {
                    target: 'en',
                    segments: [{ text: 'their address', ids: [0, 1] }],
                    glosses: ['their', 'address'],
                    note: '',
                },
            ],
        };
        let count = 0,
            payload = ok;
        const service = {
            storage: {
                get: async (k) => {
                    assert.equal(k, 'readerKeys');
                    return { readerKeys: { openai: 'fixture' } };
                },
            },
            fetchImpl: async (url, init) => {
                count++;
                assert.equal(url, 'https://api.openai.com/v1/chat/completions');
                assert.equal(init.redirect, 'error');
                assert.equal(init.credentials, 'omit');
                assert.ok(init.headers.Authorization === 'Bearer fixture');
                const body = JSON.parse(init.body),
                    request = JSON.parse(body.messages[1].content);
                assert.equal(body.store, false);
                assert.ok(body.response_format.json_schema.strict);
                assert.deepEqual(request.targets, input.targets);
                assert.ok(
                    request.start === 13 &&
                        request.selection === input.text &&
                        request.sentence === input.context,
                );
                assert.deepEqual(
                    request.words.map((w) => w.id),
                    [0, 1],
                );
                return response({
                    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(payload) } }],
                });
            },
        };
        assert.deepEqual((await runReaderCommand(service, input)).result, ok);
        assert.equal(count, 1);
        for (const patch of [
            { segments: [{ text: 'bad', ids: [2] }] },
            { segments: [{ text: 'bad', ids: [-1] }] },
            { glosses: ['only one'] },
            { note: 42 },
            { target: 'en' },
            { segments: [] },
        ]) {
            payload = { ...ok, translations: [{ ...ok.translations[0], ...patch }, ok.translations[1]] };
            assert.equal((await runReaderCommand(service, input)).error, 'invalid_alignment');
        }
        assert.equal(writes.length, 0);
        break;
    }
    case 'provider': {
        let count = 0;
        const provider = {
            storage: { get: async () => ({}) },
            fetchImpl: async (url, init) => {
                count++;
                const u = new URL(url);
                assert.equal(u.hostname, 'api.mymemory.translated.net');
                assert.equal(u.searchParams.get('langpair'), 'nl|en');
                assert.ok(!init.headers && !init.body && !url.includes('context'));
                assert.equal(init.redirect, 'error');
                assert.equal(init.credentials, 'omit');
                return response({}, 429);
            },
        };
        assert.equal(
            (await runReaderCommand(provider, { ...translate, context: 'private-context' })).status,
            429,
        );
        assert.equal(
            (await runReaderCommand(provider, { ...translate, provider: 'openai' })).error,
            'missing_key',
        );
        assert.equal(
            (await runReaderCommand(provider, { ...translate, text: 'я'.repeat(251) })).error,
            'too_long',
        );
        assert.equal(count, 1);
        break;
    }
    case 'concurrency': {
        const first = run(create);
        assert.equal((await run(create)).error, 'busy');
        assert.ok((await first).success);
        assert.deepEqual(writes, ['create-user-entry', 'add-to-list']);
        break;
    }
    case 'fragment':
    case 'withTranslation': {
        for (const patch of [
            { example: '' },
            { definition: 'not a translation' },
            { translation: withTranslation.translation },
            { headword: 'a '.repeat(27) },
            { learn: true },
        ])
            assert.equal(isValid({ ...fragment, ...patch }), false);
        for (const translation of [
            null,
            {},
            { languageCode: 'nl', text: 'huis' },
            { languageCode: 'ru', text: '' },
            { ...withTranslation.translation, extra: 1 },
        ])
            assert.equal(isValid({ ...withTranslation, translation }), false);
        const message = scenario === 'fragment' ? fragment : withTranslation;
        assert.equal(
            (await runReaderCommand({ ...params, isCurrentBinding: async () => false }, message)).error,
            'stale_selection',
        );
        assert.equal(writes.length, 0);
        const result = await run(message);
        assert.ok(result.success && result.result.created);
        assert.deepEqual(writes, ['create-user-entry', 'add-to-list']);
        assert.equal((await run(message)).error, 'existing_entry');
        assert.equal(writes.length, 2);
        break;
    }
    case 'conflicts': {
        present = true;
        for (relation of ['exact', 'inflection', 'similar'])
            for (const m of [generated, create, fragment, withTranslation])
                assert.equal((await run(m)).error, 'existing_entry');
        present = false;
        mode = 'race';
        lookupCount = 0;
        assert.equal((await run(create)).error, 'existing_entry');
        assert.equal(writes.length, 0);
        break;
    }
    case 'unavailable': {
        assert.equal(
            (await runReaderCommand({ ...params, isCurrentBinding: async () => false }, add)).error,
            'stale_selection',
        );
        assert.equal((await run({ ...create, ownerId: 'someone-else' })).error, '2000nl_session_changed');
        assert.equal(lookupCount, 0);
        mode = 'offline';
        assert.equal((await run(create)).status, 503);
        mode = 'invalid';
        assert.equal((await run(create)).error, 'invalid_lookup_response');
        mode = '';
        shared = true;
        present = true;
        assert.equal((await run({ ...add, listId })).error, 'collection_unavailable');
        assert.equal((await run({ ...add, entryId: randomUUID() })).error, 'entry_unavailable');
        assert.equal(writes.length, 0);
        break;
    }
    case 'existing': {
        present = true;
        const request = { version: 1, action: 'recent', entryId, ownerId, languageCode: 'nl' };
        assert.equal((await run(request)).error, 'entry_unavailable');
        const reply = await run(add);
        assert.ok(reply.success && !reply.result.recentFailed);
        assert.equal(reply.result.listName, 'Из Pontix · NL');
        const key = 'readerRecent:' + ownerId + ':nl';
        const rows = stored[key];
        assert.deepEqual(Object.keys(rows[0]).sort(), ['addedAt', 'entryId', 'listId']);
        assert.equal((await run(add)).result.already, true);
        assert.equal(stored[key], rows);
        assert.deepEqual(Object.keys((await run(request)).result).sort(), [
            'definition',
            'example',
            'headword',
        ]);
        assert.equal((await run({ ...request, ownerId: 'another' })).error, 'entry_unavailable');
        assert.deepEqual(writes, ['add-to-list']);
        break;
    }
    case 'generated':
    case 'create': {
        const m = scenario === 'generated' ? generated : create;
        assert.ok((await run(m)).result.created);
        assert.equal((await run(m)).error, 'existing_entry');
        assert.ok((await run(add)).result.already);
        assert.deepEqual(writes, [
            scenario === 'generated' ? 'generated' : 'create-user-entry',
            'add-to-list',
        ]);
        break;
    }
    default:
        throw new Error('Unknown scenario');
}
