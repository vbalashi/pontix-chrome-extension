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
    let display;
    Object.assign(globalThis, {
        window, document, NodeFilter: window.NodeFilter, Option: window.Option,
        ResizeObserver: class { observe() {} },
        fetch: () => assert.fail('Unexpected network request'),
        observePanelSelections: (_, callback) => { display = callback; },
        chrome: {
            runtime: { getManifest: () => manifest },
            storage: { local: { get: async () => ({ readingHome: { targets } }) }, onChanged: { addListener: noop } },
            tabs: { onActivated: { addListener: noop } },
        },
    });
    const { startReading } = await import(pathToFileURL(path.join(html, 'readingHome.js')));
    const access = {
        commercialEnabled: true, contextTranslation: 'premium_required',
        readerDiscussion: 'allowance_exhausted', aiRepliesRemaining: 0,
    };
    const calls = [];
    let failure;
    async function reader(action, args) {
        if (action === 'readerAccess') return { success: true, result: { ...access } };
        calls.push(action);
        if (action === 'basicTranslation') {
            assert.deepEqual(Object.keys(args).sort(), ['languageCode', 'target', 'text']);
            return { success: true, result: { translatedText: 'test' } };
        }
        assert.equal(action, 'accountPhrase');
        assert.deepEqual(args.targets, targets);
        if (failure) return { success: false, ...failure };
        const translations = targets.map(target => ({
            target, segments: [{ text: 'test', ids: [0] }], glosses: ['test'], note: '',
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
    const session = { connected: true, user: { id: 'fixture', email: 'reader@example.test' } };
    try {
        await startReading({ reader, session, state: {}, theme: noop, home: noop, toast: noop });
        await click('#settings');
        assert.equal(document.querySelector('.pref-identity').textContent, session.user.email);
        assert.equal(document.querySelector('.pref-server').textContent, new URL(manifest.host_permissions[0]).host);
        assert.equal(document.querySelector('.pref-account-heading .sense-brand').textContent, '2000nl Free');
        assert.ok(document.querySelector('.pref-about p').textContent.includes(manifest.version));
        await click('.pref-back');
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
        await click('.pref-back');
        window.dispatchEvent(new window.Event('focus'));
        await settle();
        await select();
        expectCalls();
        await click('#run');
        expectCalls('accountPhrase');
        assert.equal(document.querySelectorAll('.translated').length, targets.length);
        assert.equal(document.querySelector('.ask-toggle'), null);

        Object.assign(access, { readerDiscussion: 'allowed', aiRepliesRemaining: 1 });
        window.dispatchEvent(new window.Event('focus'));
        await settle();
        await select();
        await click('#run');
        expectCalls('accountPhrase');
        await click('.ask-toggle');
        assert.equal(document.querySelector('.ask-toggle').getAttribute('aria-expanded'), 'true');
        expectCalls();

        for (failure of [{ status: 503 }, { status: 403, error: 'premium_required' }]) {
            await select();
            expectCalls();
            await click('#run');
            expectCalls('accountPhrase');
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
            await check(copy, JSON.parse(fs.readFileSync(path.join(build, 'manifest.json'), 'utf8')));
        }
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
