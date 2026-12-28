// Offline panel regression. Pass unpacked directories or build both channels first.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { setImmediate: settle } = require('node:timers/promises');
const { JSDOM } = require('jsdom');

async function check(build, manifest) {
    const html = path.resolve(build, 'html');
    const { window } = new JSDOM(fs.readFileSync(path.join(html, 'sidebar.html'), 'utf8'));
    const { document } = window;
    const targets = ['en', 'de', 'fr', 'ru'];
    const noop = () => {};
    window.HTMLElement.prototype.scrollIntoView = noop;
    let display, history;
    const observers = [];
    let log;
    const local = {
        get: async () => ({ readingHome: { targets }, pontixRequestLog: structuredClone(log) }),
        set: async value => {
            log = structuredClone(value.pontixRequestLog);
            for (const fn of observers) fn({ pontixRequestLog: { newValue: log } }, 'local');
        },
    };
    const { controlLog, beginLog } = await import(pathToFileURL(path.join(build, 'readerLog.js')));
    Object.assign(globalThis, {
        window, document, innerWidth: 350, innerHeight: 700, NodeFilter: window.NodeFilter, Option: window.Option,
        ResizeObserver: class { observe() {} },
        fetch: () => assert.fail('Unexpected network request'),
        observePanelSelections: (_, callback, probe, tabs) => { display = callback; history = tabs; },
        chrome: {
            runtime: { getManifest: () => manifest },
            storage: { local, onChanged: { addListener: fn => observers.push(fn) } },
            tabs: { onActivated: { addListener: noop } },
        },
    });
    const { startReading } = await import(pathToFileURL(path.join(html, 'readingHome.js')));
    const { loadAligned } = await import(pathToFileURL(path.join(html, 'readingAccess.js')));
    const original = { now: Date.now, timer: globalThis.setTimeout };
    try {
        let clock = 0, calls = 0;
        Date.now = () => clock;
        globalThis.setTimeout = (done, ms) => { clock += ms; done(); };
        const pending = { success: true, result: { status: 'pending', retryAfterMs: 2000 } };
        const load = (reader, current = () => true) =>
            loadAligned({ reader, selection: { selectedText: 'huis' }, targets, current });
        const ready = await load(() => ++calls === 7 ? { success: true, result: { status: 'ready' } } : pending);
        assert.equal(ready.result.status, 'ready');
        assert.equal(clock, 26000);
        calls = 0;
        assert.equal(await load(() => { calls++; return pending; }, () => calls === 0), null);
        assert.equal(calls, 1);
        const start = clock;
        assert.equal(await load(() => pending), pending);
        assert.ok(clock - start >= 50000 && clock - start < 60000);
    } finally {
        Date.now = original.now;
        globalThis.setTimeout = original.timer;
    }
    const access = {
        commercialEnabled: true, contextTranslation: 'premium_required',
        readerDiscussion: 'allowance_exhausted', aiRepliesRemaining: 0,
    };
    const calls = [];
    let failure, pause;
    async function reader(action, args) {
        if (action === 'diagnosticLog') return controlLog(local, args.operation);
        if (action === 'readerAccess') return { success: true, result: { ...access } };
        calls.push(action);
        if (action === 'readingLookup') return { success: true, result: { items: [] } };
        if (action === 'accountTranslation') return { success: true, result: { translatedText: 'plain' } };
        if (action === 'basicTranslation') {
            assert.deepEqual(Object.keys(args).sort(), ['languageCode', 'target', 'text']);
            return { success: true, result: { translatedText: 'test' } };
        }
        assert.equal(action, 'accountPhrase');
        assert.deepEqual(args.targets, targets);
        if (pause) await pause;
        if (failure) return { success: false, ...failure };
        const words = args.text.split(' ');
        const translations = targets.map(target => ({
            target, segments: words.map((_, i) => ({ text: 'test ', ids: [i] })), glosses: words, note: '',
        }));
        return { success: true, result: { source: 'nl', translations, discussion: true } };
    }

    const select = async () => {
        display({ selectedText: 'huis', sentence: 'Een huis.', languageCode: 'nl', url: 'https://reader.test/' });
        await settle();
    };
    const click = async selector => {
        document.querySelector(selector).click();
        await settle();
    };
    const expectCalls = (...actions) => assert.deepEqual(calls.splice(0), actions);
    const google = targets.map(() => 'basicTranslation');
    const page = {
        tabId: 7, frameId: 0, url: 'https://reader.test/', selectedText: 'huis',
        sentence: 'Een huis.', languageCode: 'nl',
        sourceBinding: { documentId: 'document', navigationId: 'page', charStart: 4, charEnd: 8 },
    };
    async function tabReturn(...expected) {
        display({ ...page, restored: true });
        await settle();
        expectCalls();
        await click('#run');
        expectCalls(...expected, 'readingLookup');
        history.leave(7);
        display({});
        await settle();
        assert.equal(document.querySelector('.translated'), null);
        display({ ...page, tabId: 8, restored: true });
        await settle();
        assert.ok(document.querySelector('#run'));
        display({});
        display({ ...page, restored: true });
        await settle();
        expectCalls();
        assert.equal(document.querySelector('#run'), null);
        assert.equal(document.querySelectorAll('.translated').length, targets.length);
        assert.ok(document.querySelector('#dictionary .sense-name'));
        history.leave(7);
        display({});
        display({ ...page, restored: true, sentence: 'Het huis.' });
        await settle();
        expectCalls();
        assert.ok(document.querySelector('#run'));
    }
    const { tabTranslations } = await import(pathToFileURL(path.join(html, 'readingConnection.js')));
    const cache = tabTranslations();
    const view = { permitted: true, aligned: { translations: targets.map(target => ({ target })) } };
    const scope = { key: 'owner-provider' };
    const same = { ...page, restored: true };
    for (const args of [
        [same, { key: 'other' }, targets], [same, scope, ['de']],
        [{ ...same, sourceBinding: { ...page.sourceBinding, documentId: 'other' } }, scope, targets],
        [{ ...same, selectedText: 'other' }, scope, targets], [page, scope, targets],
    ]) {
        cache.save(page, scope, targets, view);
        assert.equal(cache.take(...args), undefined);
    }
    cache.save(page, scope, targets, { permitted: true, plainResults: new Map() });
    assert.equal(cache.take(same, scope, targets), undefined);
    const session = { connected: true, user: { id: 'fixture', email: 'reader@example.test' } };
    try {
        await startReading({ reader, session, state: {}, theme: noop, home: noop, toast: noop });
        await click('#settings');
        assert.equal(document.querySelector('.pref-identity').textContent, session.user.email);
        assert.equal(document.querySelector('.pref-server').textContent, new URL(manifest.host_permissions[0]).host);
        assert.equal(document.querySelector('.pref-account-heading .sense-brand').textContent, '2000nl Free');
        assert.ok(document.querySelector('.pref-about p').textContent.includes(manifest.version));
        assert.equal(document.querySelector('details.pref-about'), null);
        assert.equal(await beginLog(local, 'accountPhrase'), undefined);
        assert.equal(document.querySelector('.log-chip').hidden, true);
        await click('.log-toggle');
        assert.equal(document.querySelector('.log-chip').hidden, false);
        const first = await beginLog(local, 'accountPhrase');
        const second = await beginLog(local, 'readingLookup');
        const id = 'a1234567-0000-4000-8000-012345678901';
        await Promise.all([
            first({ success: false, error: 'provider_response_error', status: 502, text: 'private' }, id),
            second({ success: true, result: { text: 'private' }, error: 'private' }, 'private'),
        ]);
        assert.equal(log.entries.length, 2);
        assert.equal(JSON.stringify(log).includes('private'), false);
        const opened = new Promise(done => document.querySelector('.pref-log details').addEventListener('toggle', done, { once: true }));
        await click('.pref-log summary');
        await opened;
        assert.match(document.querySelector('.pref-log pre').textContent, /provider_response_error/);
        assert.equal(log.entries[0].requestId, id);
        await click('.pref-back');
        await click('.log-chip');
        assert.match(document.querySelector('.pref-log small').textContent, /2 из 500/);
        const stale = await beginLog(local, 'basicTranslation');
        await click('.log-clear');
        await stale({ success: true });
        assert.equal(log.entries.length, 0);
        assert.equal(log.enabled, true);
        log.entries = Array.from({ length: 500 }, (_, at) => ({ at }));
        await (await beginLog(local, 'accountPhrase'))({ success: true });
        assert.equal(log.entries.length, 500);
        assert.equal(log.entries[0].at, 1);
        const pendingStop = await beginLog(local, 'accountPhrase');
        await click('.log-toggle');
        assert.equal(document.querySelector('.log-chip').hidden, true);
        await click('.log-clear');
        await pendingStop({ success: true });
        assert.equal(log.entries.length, 0);
        assert.equal(log.enabled, false);
        await click('.pref-back');
        await tabReturn(...google);
        await select();
        expectCalls();
        await click('#run');
        expectCalls(...google);
        await select();
        expectCalls();
        assert.match(document.querySelector('#translation-info').textContent, /выключен/);
        await click('#follow-site');
        assert.match(document.querySelector('#translation-info').textContent, /автоматически/);
        expectCalls(...google);
        await select();
        expectCalls(...google);

        display({ selectedText: 'huis', languageCode: 'nl', url: 'https://reader.test/', restored: true });
        await settle();
        expectCalls();
        await click('#run');
        expectCalls(...google);
        await click('.offer-heading .info-button');
        assert.equal(document.querySelectorAll('.offer-example i strong').length, 2);
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
        assert.equal(document.querySelector('.offer-example').hidden, true);

        // A site grant for Google cannot initiate Premium requests. Zero replies
        // suppress discussion but must not block an explicit contextual translation.
        access.contextTranslation = 'allowed';
        await click('#settings');
        assert.equal(document.querySelector('.pref-account-heading .sense-brand').textContent, '2000nl Premium');
        assert.equal(document.querySelector('.pref-billing'), null);
        assert.equal(document.querySelector('.pref-account p'), null);
        await click('.pref-back');
        window.dispatchEvent(new window.Event('focus'));
        await settle();
        await select();
        expectCalls();
        await click('#run');
        expectCalls('accountPhrase');
        assert.equal(document.querySelectorAll('.translated').length, targets.length);
        assert.equal(document.querySelector('.ask-toggle'), null);

        await tabReturn('accountPhrase');
        // Real rendering and hover wiring after opening the full sentence.
        for (const [limit, n, expand] of [[undefined, 26, true], [60, 37, true], [60, 60, false],
            [60, 61, true], [100, 100, true], [100, 101, false], [25, 26, false]]) {
            display({});
            access.alignmentWordLimit = limit;
            window.dispatchEvent(new window.Event('focus'));
            await settle();
            const sentence = Array(n).fill('huis').join(' ');
            display({ selectedText: expand ? 'huis huis huis' : sentence, sentence, languageCode: 'nl', url: page.url });
            await settle();
            await click('#run');
            if (expand) {
                expectCalls('accountPhrase');
                await click('#sentence-toggle');
            }
            const aligned = n <= (limit ?? 25);
            const note = document.querySelector('.alignment-limit');
            assert.equal(note.hidden, aligned);
            if (aligned) {
                expectCalls('accountPhrase');
                const word = document.querySelector('#selection [data-ids="' + (n - 1) + '"]');
                word.onmouseenter();
                assert.equal(document.querySelectorAll('.translated .chosen').length, targets.length);
                word.onmouseleave();
            } else {
                expectCalls(...targets.map(() => 'accountTranslation'));
                assert.ok(note.textContent.includes(String(limit ?? 25)));
                assert.equal(document.querySelector('.translated .aligned-word'), null);
            }
            if (expand) {
                await click('#sentence-toggle');
                assert.equal(note.hidden, true);
                expectCalls();
            }
        }
        Object.assign(access, { readerDiscussion: 'allowed', aiRepliesRemaining: 1 });
        window.dispatchEvent(new window.Event('focus'));
        await settle();
        await select();
        await click('#run');
        expectCalls('accountPhrase');
        await click('.ask-toggle');
        assert.equal(document.querySelector('.ask-toggle').getAttribute('aria-expanded'), 'true');
        expectCalls();

        let resume;
        pause = new Promise(resolve => { resume = resolve; });
        await select();
        let slow;
        globalThis.setTimeout = (done, ms, ...args) => {
            if (ms === 8000) slow = done;
            return original.timer(done, ms, ...args);
        };
        try {
            await click('#run');
        } finally {
            globalThis.setTimeout = original.timer;
        }
        expectCalls('accountPhrase');
        const status = document.querySelector('.translation-progress[role=status]');
        assert.match(status.textContent, /Переводим/);
        slow();
        assert.match(status.textContent, /больше времени/);
        expectCalls();
        resume();
        await settle();
        pause = undefined;
        assert.equal(document.querySelector('.translation-progress'), null);
        assert.equal(document.querySelectorAll('.translated').length, targets.length);

        failure = { status: 502, error: 'provider_response_error' };
        await select();
        await click('#run');
        expectCalls('accountPhrase');
        assert.match(document.querySelector('#translations').textContent, /ответ ИИ/);
        assert.equal(document.querySelectorAll('#translations button').length, 1);
        failure = null;
        await click('#translations button');
        expectCalls('accountPhrase');
        assert.equal(document.querySelectorAll('.translated').length, targets.length);
        for (failure of [
            { status: 502, error: 'provider_timeout' }, { status: 504 }, { error: 'timeout' },
            { status: 502 }, { status: 503 }, { error: 'network' },
            { status: 403, error: 'premium_required' },
        ]) {
            await select();
            expectCalls();
            await click('#run');
            expectCalls('accountPhrase');
            assert.equal(document.querySelector('.translation-progress'), null);
            if (failure.status === 403) continue;
            const expected = failure.error === 'network' ? /Проверьте соединение/
                : failure.status === 504 || failure.error ? /Не дождались перевода/ : /Сервис перевода/;
            assert.match(document.querySelector('#translations').textContent, expected);
            assert.equal(document.querySelectorAll('#translations button').length, 1);
        }
        // A downgrade cannot revive the old Google grant or fall back automatically.
        assert.equal(document.querySelector('#follow-site').getAttribute('aria-checked'), 'false');
        await click('#run');
        expectCalls(...google);
        console.log('PASS offline panel consent and zero assistant allowance:', path.basename(build));
    } finally {
        window.close();
    }
}

async function main() {
    const paths = process.argv.slice(2);
    // Keep ESM detection independent of the Node version and the developer's package.json.
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pontix-access-'));
    try {
        fs.writeFileSync(path.join(temp, 'package.json'), '{"type":"module"}');
        const builds = paths.length ? paths : ['.build/reader-store', '.build/reader'];
        for (const [index, build] of builds.entries()) {
            const copy = path.join(temp, index.toString(), path.basename(build));
            fs.cpSync(path.join(build, 'html'), path.join(copy, 'html'), { recursive: true });
            fs.copyFileSync(path.join(build, 'readerLog.js'), path.join(copy, 'readerLog.js'));
            await check(copy, JSON.parse(fs.readFileSync(path.join(build, 'manifest.json'), 'utf8')));
        }
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
