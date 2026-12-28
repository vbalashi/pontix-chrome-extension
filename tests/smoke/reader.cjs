// Use Chrome for Testing, a temporary profile, and local fixtures only.
const assert = require('node:assert/strict');
const fs = require('node:fs'),
    path = require('node:path'),
    os = require('node:os');
const { chromium } = require('playwright-core');
const {
    target,
    until,
    fixtureServer,
    word,
    article,
    sentence,
    longSentence,
    passage,
    definition,
    phrase,
    draftDefinition,
} = require('./connect-panel.cjs');
const origin = 'https://app.2000nl.app';
async function run() {
    assert.ok(process.env.CHROME_BINARY, 'Set CHROME_BINARY to the Chrome for Testing executable');
    const store = process.env.READER_STORE_SMOKE === '1';
    const extensionId = store ? 'ofmhmmhipihfilncknbacapjhdfhjnhn' : 'odbdniaogfjdkaalmomnjmlnpphhcnad';
    const build = path.resolve(process.env.READER_BUILD || (store ? '.build/reader-store' : '.build/reader'));
    assert.ok(fs.existsSync(path.join(build, 'manifest.json')), 'Run npm run package:reader first');
    const stable = process.env.READER_COMPANION_BUILD && path.resolve(process.env.READER_COMPANION_BUILD);
    if (store) assert.ok(!stable && process.env.READER_ACCESS_SMOKE, 'Store uses the same ID as the standard build and only the current panel');
    const extensionPaths = stable ? stable + ',' + build : build;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pontix-connect-'));
    const profile = path.join(dir, 'profile');
    const fixture = fixtureServer(dir, true, store);
    let ctx;
    try {
        await new Promise((resolve) => fixture.server.listen(0, '127.0.0.1', resolve));
        const port = fixture.server.address().port;
        ctx = await chromium.launchPersistentContext(profile, {
            executablePath: process.env.CHROME_BINARY,
            headless: true,
            args: [
                '--remote-debugging-port=0',
                '--no-proxy-server',
                '--ignore-certificate-errors',
                '--host-resolver-rules=MAP api.mymemory.translated.net 127.0.0.1:' +
                    port +
                    ', MAP api.openai.com 127.0.0.1:' +
                    port +
                    ', MAP app.2000nl.app 127.0.0.1:' +
                    port +
                    ', MAP translate.googleapis.com 127.0.0.1:' +
                    port +
                    ', MAP api-free.deepl.com 127.0.0.1:' +
                    port +
                    ', MAP * ~NOTFOUND, EXCLUDE localhost',
                '--disable-extensions-except=' + extensionPaths,
                '--load-extension=' + extensionPaths,
            ],
        });
        async function findWorker(extensionId) {
            const predicate = (worker) => new URL(worker.url()).hostname === extensionId;
            return (
                ctx.serviceWorkers().find(predicate) ||
                ctx.waitForEvent('serviceworker', { predicate, timeout: 10000 })
            );
        }
        const worker = await findWorker(extensionId);
        const companion = stable && (await findWorker('ofmhmmhipihfilncknbacapjhdfhjnhn'));
        if (companion) {
            // These are temporary, isolated extension stores in the smoke profile.
            await companion.evaluate(() => chrome.storage.local.set({ isolationProbe: true }));
            assert.equal(
                await worker.evaluate(
                    async () => !!(await chrome.storage.local.get('isolationProbe')).isolationProbe,
                ),
                false,
            );
        }
        assert.equal(
            await worker.evaluate(() => chrome.identity.getRedirectURL()),
            'https://' + extensionId + '.chromiumapp.org/',
        );
        if (process.env.READER_PHRASE_SMOKE) {
            await worker.evaluate(async () =>
                chrome.storage.local.set({
                    readerKeys: { openai: 'local-test' },
                    readerPreferences: {
                        active: 0,
                        profiles: [
                            {
                                name: 'Test',
                                services: [
                                    ['ru', 'openai'],
                                    ['en', 'openai'],
                                ],
                            },
                        ],
                        sites: {
                            'http://pontix.test': JSON.stringify([
                                'nl',
                                [
                                    ['ru', 'openai'],
                                    ['en', 'openai'],
                                ],
                                false,
                                null,
                            ]),
                        },
                    },
                }),
            );
        }
        if (!process.env.READER_PHRASE_SMOKE && !process.env.READER_ACCESS_SMOKE) {
            await worker.evaluate(async () =>
                chrome.storage.local.set({
                    readerPreferences: {
                        active: 0,
                        profiles: [
                            {
                                name: 'Personal',
                                services: [
                                    ['ru', 'memory'],
                                    ['en', 'memory'],
                                ],
                            },
                        ],
                    },
                }),
            );
        }
        if (process.env.READER_ACCESS_SMOKE) {
            // Recover from the discontinued mode without deleting stored profiles.
            await worker.evaluate(() =>
                chrome.storage.local.set({
                    readerPreferences: {
                        active: 0,
                        readingHome: false,
                        profiles: [{ name: 'Custom', services: [['ru', 'memory']] }],
                        sites: { 'https://example.test': true },
                    },
                }),
            );
        }
        const web = ctx.pages()[0];
        const helper = await ctx.newPage();
        await ctx.route(article, (route) =>
            route.fulfill({
                contentType: 'text/html',
                body:
                    '<html lang="nl"><meta charset="utf-8"><p>' +
                    (process.env.READER_ACCESS_SMOKE ? passage + ' ' : '') +
                    'Hij kocht een nieuw boek. ' +
                    sentence +
                    ' ' +
                    longSentence +
                    '</p></html>',
            }),
        );
        await web.goto(article);
        await helper.goto(new URL('html/sidebar.html?launcher', worker.url()).href);
        const windowId = await worker.evaluate(async () => (await chrome.windows.getCurrent()).id);
        await helper.evaluate((id) => {
            const button = document.createElement('button');
            button.id = 'launch';
            button.textContent = 'Open native panel';
            button.onclick = () => chrome.sidePanel.open({ windowId: id });
            document.body.prepend(button);
        }, windowId);
        async function openPanel() {
            await helper.locator('#launch').click();
            await web.bringToFront();
            return target(profile, (url) => url.endsWith('/html/sidebar.html'));
        }
        let panel = await openPanel();
        // Optional QA artifacts are from the disposable profile and synthetic text only.
        const shots = process.env.READER_SHOTS;
        async function shot(name, lower = false) {
            if (!shots) return;
            fs.mkdirSync(shots, { recursive: true });
            const top = await panel.evaluate("document.querySelector('main').scrollTop");
            if (lower) await panel.evaluate("document.querySelector('main').scrollTop = 100000");
            try {
                await new Promise((resolve) => setTimeout(resolve, 180));
                fs.writeFileSync(path.join(shots, name + '.png'), await panel.screenshot());
            } finally {
                if (lower) await panel.evaluate(`document.querySelector('main').scrollTop = ${top}`);
            }
        }
        const visible = (selector) =>
            panel.evaluate(`!!document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`);
        const waitFor = (selector) => until('visible ' + selector, () => visible(selector));
        async function clickSelector(selector) {
            const button = `document.querySelector(${JSON.stringify(selector)})`;
            await until(selector + ' enabled', () =>
                panel.evaluate(`${button}?.matches(':enabled') && ${button}.checkVisibility()`),
            );
            await panel.evaluate(`${button}.click()`);
        }
        const language = async code => panel.evaluate(`(() => {
            const picker = document.querySelector('#ui-language');
            picker.value = "${code}";
            picker.dispatchEvent(new Event('change'));
            return document.documentElement.lang;
        })()`);
        const click = (id) => clickSelector('#' + id);
        const resultIncludes = (text) =>
            panel.evaluate(
                `document.getElementById('connect-result').textContent.includes(${JSON.stringify(text)})`,
            );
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
            await until('captured selection', () =>
                panel.evaluate(
                    `document.getElementById('selection').textContent === ${JSON.stringify(text)}`,
                ),
            );
        }
        console.log('Panel launched');
        if (process.env.READER_PHRASE_SMOKE) {
            await select(phrase);
            assert.equal(fixture.calls.personal, 0);
            await click('run');
            await until('two aligned translations', () =>
                panel.evaluate("document.querySelectorAll('.translated').length===2"),
            );
            await panel.evaluate(
                "document.querySelectorAll('#selection .word')[1].dispatchEvent(new MouseEvent('mouseenter'))",
            );
            assert.ok(
                await panel.evaluate(
                    "document.querySelector('#phrase-gloss').checkVisibility() && document.querySelectorAll('.translated .chosen').length===2",
                ),
            );
            await clickSelector('#selection .word:nth-of-type(2)');
            assert.ok(
                await panel.evaluate(
                    "document.querySelector('#selection').textContent==='nieuw' && document.querySelector('.translated').textContent==='новая'",
                ),
            );
            await clickSelector('#tools button');
            assert.ok(await panel.evaluate("document.querySelectorAll('#selection .word').length===3"));
            assert.equal(fixture.calls.personal, 1);
            assert.equal(fixture.calls.lookup, 0);
            assert.equal(fixture.actions.length, 0);
            panel.close();
            console.log(
                'PASS native phrase, fresh consent, two languages, hover, child and back, one request',
            );
            return;
        }
        if (process.env.READER_ACCESS_SMOKE) {
            const detected = await helper.evaluate(async () => {
                const { selectionLanguage } = await import('./readingAccess.js');
                const results = [];
                for (const [selectedText, sentence] of [
                    ['met', 'Ik sprak met de makelaar.'],
                    ['met', 'I met the broker by the canal.'],
                    ['traf', 'Ich traf den Makler am Kanal.'],
                    ['hun', 'Dat zyn ook makelaars in koffi, doch hun adres behoeft ge niet te weten.'],
                ]) {
                    results.push(
                        await selectionLanguage(
                            { selectedText, sentence, sourceBinding: { source: { languageCode: 'nl' } } },
                            (text) => chrome.i18n.detectLanguage(text),
                        ),
                    );
                }
                return results;
            });
            assert.deepEqual(detected, ['nl', 'en', 'de', 'nl']);
            await waitFor('#empty-paste');
            assert.ok(!await visible('#paste-text'));
            await click('settings');
            assert.ok(
                await panel.evaluate(
                    `document.querySelector('.theme-picker [aria-pressed=true]').value === 'system'`,
                ),
            );
            for (const mode of ['dark', 'light', 'system']) {
                await clickSelector('.theme-picker button[value=' + mode + ']');
                assert.ok(
                    await panel.evaluate(
                        `document.querySelector('.theme-picker [aria-pressed=true]').value === '${mode}' && document.documentElement.dataset.theme === ('${mode}' === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : '${mode}')`,
                    ),
                );
            }
            assert.ok(
                await worker.evaluate(async store => {
                    const { readerPreferences: p } = await chrome.storage.local.get('readerPreferences');
                    if (p.profiles[0].name !== 'Custom') return false;
                    return store
                        ? p.readingHome === false && p.sites['https://example.test'] === true
                        : p.readingHome === true && Object.keys(p.sites).length === 0;
                }, store),
            );
            for (const [locale, pasteLabel] of [['en','Paste text'], ['nl','Tekst plakken'], ['ru','Вставить текст']]) {
                assert.equal(await language(locale), locale);
                assert.equal(await panel.evaluate("document.getElementById('empty-paste').textContent"), pasteLabel);
                await shot('preferences-' + locale);
            }
            await click('my-languages');
            await clickSelector('.favorite-languages input[value=fr]');
            await clickSelector('.favorite-languages input[value=nl]');
            await click('profiles');
            await clickSelector('.reading-language input[value=de]');
            await clickSelector('.reading-language input[value=fr]');
            assert.ok(await panel.evaluate(`document.querySelector('.reading-language input[value=nl]').disabled &&
                document.querySelector('.reading-menu').innerText.includes('Выбрано 4 языка')`));
            await clickSelector('.reading-language input[value=fr]');
            assert.ok(await panel.evaluate("!document.querySelector('.reading-language input[value=nl]').disabled"));
            await clickSelector('.reading-language input[value=de]');
            await clickSelector('.manage-languages');
            await clickSelector('.favorite-languages input[value=nl]');
            await clickSelector('.favorite-languages input[value=fr]');
            await click('profiles');
            assert.equal(
                await panel.evaluate(
                    "Array.from(document.querySelectorAll('.reading-language input'), n => n.value).join(',')",
                ),
                'ru,en,de',
            );
            await click('profiles');
            await panel.evaluate(
                `Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>{throw Error('denied')}}, configurable:true});true`,
            );
            assert.equal(await panel.evaluate("!!document.querySelector('#refresh-page')"), false);
            await panel.evaluate(`void (async()=>{
                const {checkReaderPage}=await import(chrome.runtime.getURL('html/readingConnection.js'));
                const host=document.createElement('div');
                host.innerHTML='<button id="empty-paste"></button>';
                let active=true, reloads=0, probes=0;
                const tabs={
                    get:async()=>({active,status:'complete',url:'https://example.test'}),
                    sendMessage:async()=>{probes++;throw Error('disconnected')},
                    reload:async()=>{reloads++},
                };
                await checkReaderPage({tabs},123,true,()=>true,host);
                if(probes!==2 || reloads!==0 || !host.querySelector('#empty-paste')) return false;
                const refresh=host.querySelector('#refresh-page');
                refresh.click(); await new Promise(resolve=>setTimeout(resolve,0));
                active=false;
                refresh.click(); await new Promise(resolve=>setTimeout(resolve,0));
                return reloads===1;
            })().then(ok=>window.connectionProbePassed=ok)`);
            await until('stale tab notice and guarded reload', () =>
                panel.evaluate('window.connectionProbePassed === true'),
            );

            await click('empty-paste');
            await until('denied paste', () =>
                panel.evaluate(
                    "document.body.innerText.includes('вручную') && document.activeElement.id === 'paste-input'",
                ),
            );
            await shot('paste-denied');
            assert.ok(!(await visible('#paste-allow')));
            await panel.evaluate(`(()=>{
                window.permissionPrompts=0;
                chrome.permissions.request=async({permissions})=>{
                    if (permissions.join(',')==='clipboardRead') window.permissionPrompts++;
                    return false;
                };
                navigator.clipboard.readText=async()=>{throw new DOMException('denied','NotAllowedError')};
            })()`);
            await click('paste-text');
            await waitFor('#paste-allow');
            assert.ok(!(await visible('#paste-source')));
            assert.equal(await panel.evaluate('window.permissionPrompts'), 0);
            await shot('paste-optional-permission');
            await click('paste-allow');
            await until('manual field focused on denied permission', () =>
                panel.evaluate("window.permissionPrompts===1 && document.activeElement.id==='paste-input'"),
            );
            await panel.evaluate("navigator.clipboard.readText=async()=>'';true");
            await click('paste-text');
            await until('empty clipboard differs from a denial', () =>
                panel.evaluate(
                    "!document.body.innerText.includes('вручную') && !document.querySelector('#paste-input').value && document.querySelector('#translate-paste').disabled",
                ),
            );
            await shot('paste-empty');
            await panel.evaluate("navigator.clipboard.readText=async()=>'second copy';true");
            await click('paste-text');
            await until('new clipboard input', () =>
                panel.evaluate("document.querySelector('#paste-input').value==='second copy'"),
            );
            await click('cancel-paste');
            await panel.evaluate(
                'navigator.clipboard.readText=async()=>new Promise(resolve=>window.finishRead=resolve);true',
            );
            await click('empty-paste');
            await panel.evaluate(`(()=>{
                const field=document.querySelector('#paste-input');
                field.value='bank';
                field.dispatchEvent(new Event('input'));
                window.finishRead('late answer');
            })()`);
            await until('ambiguous manual input', () =>
                panel.evaluate(
                    "document.querySelector('#paste-input').value==='bank' && document.querySelector('#translate-paste').disabled && document.querySelector('#paste-source').checkVisibility()",
                ),
            );
            assert.equal(fixture.calls.personal, 0);
            await click('cancel-paste');
            await select(phrase);
            assert.equal(fixture.calls.personal, 0);
            assert.ok(
                await panel.evaluate(
                    "document.getElementById('run').innerText==='Перевести' && !document.body.innerText.includes('Google')",
                ),
            );
            await clickSelector('.info-button');
            assert.ok(await panel.evaluate("document.body.innerText.includes('Google')"));
            await clickSelector('.info-button');
            await click('follow-site');
            await until('two guest translations', () =>
                panel.evaluate("document.querySelectorAll('.translated').length===2"),
            );
            await click('profiles');
            await clickSelector('.reading-language button:not([hidden])');
            assert.ok(await panel.evaluate("document.querySelector('.translation').dataset.target==='en'"));
            assert.ok(await panel.evaluate(`
                [...document.querySelectorAll('.reading-language input')].map(n => n.value).join(',') === 'en,ru,de' &&
                document.querySelector('.reading-language small:not([hidden])').closest('.reading-language').querySelector('input').value === 'en'`));
            await click('profiles');
            await until('only presentation saved', () =>
                worker.evaluate(async () => {
                    const prefs = (await chrome.storage.local.get('readingHome')).readingHome;
                    return (
                        prefs?.targets?.join(',') === 'en,ru' &&
                        prefs.favorites.join(',') === 'ru,en,de' &&
                        Object.keys(prefs).sort().join(',') === 'favorites,locale,targets,theme' && prefs.locale === 'ru'
                    );
                }),
            );
            assert.equal(fixture.calls.personal, 2);
            assert.equal(fixture.calls.translate, 0);
            await select(word);
            await until('guest choice applies only to this site', () => fixture.calls.personal === 4);
            await click('follow-site');
            assert.ok(
                await panel.evaluate(
                    "document.getElementById('follow-site').getAttribute('aria-checked')==='false'",
                ),
            );
            await select(phrase);
            await until('stopping restores the one-off choice', () =>
                panel.evaluate("!!document.querySelector('#run')"),
            );
            assert.equal(fixture.calls.personal, 4);
            await click('run');
            await until('one more guest translation', () => fixture.calls.personal === 6);
            await click('explain-selection');
        }
        if (process.env.READER_PREMIUM_SMOKE) fixture.calls.free = true;
        await click('connect-sign-in');
        const consent = await target(profile, (url) => url.startsWith(origin + '/connect/authorize'));
        await consent.evaluate("document.getElementById('approve').click()");
        consent.close();
        await until('connected session', () =>
            panel.evaluate(
                process.env.READER_ACCESS_SMOKE
                    ? "document.body.dataset.connected==='true'"
                    : "document.getElementById('account').textContent.includes('✓')",
            ),
        );
        await web.bringToFront();
        assert.equal(
            await worker.evaluate(
                async () =>
                    (await chrome.storage.local.get('pontix2000nlConnectSession')).pontix2000nlConnectSession
                        ?.client_id,
            ),
            store ? 'pontix_chrome' : 'pontix_chrome_reader_test',
        );
        if (companion) {
            assert.equal(
                await companion.evaluate(
                    async () =>
                        !!(await chrome.storage.local.get('pontix2000nlConnectSession'))
                            .pontix2000nlConnectSession,
                ),
                false,
            );
            console.log('PASS distinct client IDs and isolated sessions in one profile');
        }
        console.log('Connected');
        if (process.env.READER_PREMIUM_SMOKE) {
            assert.ok(process.env.READER_ACCESS_SMOKE);
            await select(word);
            await waitFor('#run');
            assert.ok(await panel.evaluate(`document.querySelector('.reading-consent').textContent.includes('Google') &&
                document.querySelector('#follow-site').getAttribute('aria-checked') === 'false'`));
            await click('follow-site');
            await waitFor('#open-billing');
            await until('free account uses Google and retains dictionary access', () =>
                fixture.calls.personal === 8 && fixture.calls.lookup > 0);
            assert.equal(fixture.calls.translate, 0);
            await clickSelector('.offer-heading .info-button');
            await waitFor('.offer-example');
            await shot('free');
            await click('follow-site');
            fixture.calls.googleError = true;
            await select(phrase);
            await select(word);
            await click('run');
            await waitFor('#translations button');
            await waitFor('.sense-option');
            await panel.evaluate(
                "Array.from(document.querySelectorAll('.sense-option')).find(el=>el.querySelector('.sense-name').textContent==='Book').click()",
            );
            await clickSelector('.sense-article .sense-add');
            await waitFor('.sense-saved');
            assert.equal(fixture.collections.added, 1);
            assert.equal(fixture.calls.translate, 0);
            fixture.calls.googleError = false;
            await click('follow-site');
            console.log('PASS Free saves a meaning during Google outage');
            const tab = ctx.waitForEvent('page', { timeout: 5000 });
            await click('open-billing');
            const billing = await tab;
            await until('billing screen', () => fixture.calls.billing);
            assert.equal(billing.url(), origin + '/?destination=billing');
            fixture.calls.free = false;
            await billing.close();
            await web.bringToFront();
            await select(phrase);
            await until('return from billing resets consent', () => panel.evaluate(`
                document.querySelector('#follow-site')?.getAttribute('aria-checked') === 'false' &&
                document.querySelector('.reading-consent')?.textContent.includes('ИИ')`));
            assert.equal(fixture.calls.personal, 10);
            assert.equal(fixture.calls.translate, 0);
            await click('run');
            await until('contextual translation', () => fixture.calls.translate === 2);
            await waitFor('.reading-note');
            fixture.calls.accessError = true;
            await panel.evaluate("window.dispatchEvent(new Event('focus'))");
            await waitFor('#run');
            assert.ok(!(await visible('.translated')));
            await click('run');
            await waitFor('#retry-access');
            await until('Google is available during an access outage', () => fixture.calls.personal === 12);
            assert.ok(!(await visible('#open-billing')));
            fixture.calls.accessError = false;
            await click('retry-access');
            await waitFor('#run');
            fixture.calls.denied = true;
            await click('run');
            await until('expired Premium', () => fixture.calls.denials === 1);
            await waitFor('#run');
            assert.equal(fixture.calls.personal, 12);
            assert.equal(fixture.calls.translate, 2);
            await click('run');
            await waitFor('#open-billing');
            await until('explicit Google consent after downgrade', () => fixture.calls.personal === 14);
            assert.equal(fixture.calls.denials, 1);
            await waitFor('.sense-draft-access');
            assert.ok(await panel.evaluate(`document.querySelector('.sense-draft-access').textContent.includes('2000nl Premium') &&
                !document.querySelector('.sense-prepare') && document.querySelectorAll('#open-billing').length === 1`));
            assert.equal(fixture.calls.draft, 0);
            fixture.calls.denied = false;
            await panel.evaluate("window.dispatchEvent(new Event('focus'))");
            await click('run');
            await waitFor('.sense-prepare');
            fixture.calls.accessError = true;
            await clickSelector('.sense-prepare');
            await waitFor('.sense-retry');
            assert.ok(await panel.evaluate(`document.querySelector('#dictionary').textContent.includes('временно недоступна') &&
                !document.querySelector('#open-billing')`));
            fixture.calls.accessError = false;
            fixture.calls.free = true;
            await clickSelector('.sense-retry');
            await waitFor('#open-billing');
            assert.ok(await panel.evaluate(`document.querySelector('#status').textContent.includes('Premium') &&
                !document.querySelector('.sense-prepare, .translated')`));
            assert.equal(fixture.calls.draft, 0);
            console.log('PASS Google, billing return, access error, translation and article downgrade without generation');
            return;
        }
        if (process.env.READER_ACCESS_SMOKE) {
            await select(word);
            await waitFor('#run');
            await waitFor('.reading-consent');
            assert.ok(
                await panel.evaluate(
                    "document.querySelector('.reading-consent').textContent.includes('2000nl')",
                ),
            );
            await shot('account-first-selection');
            assert.equal(fixture.calls.lookup, 0);
            assert.equal(fixture.calls.translate, 0);
            await select('bibliotheek');
            await click('sentence-toggle');
            await until('long sentence via plain translation', () =>
                panel.evaluate(
                    "Array.from(document.querySelectorAll('.translated'), node => node.innerText).join(',') === 'long en,long ru'",
                ),
            );
            assert.ok(
                await panel.evaluate(
                    `!!document.querySelector('.translation[data-target=ru] .other-note:not([open]) .reading-note') && !document.body.innerText.includes('Только здесь')`,
                ),
            );
            await click('sentence-toggle');
            assert.ok(
                await panel.evaluate(
                    "!!document.querySelector('#run') && !document.querySelector('.translated')",
                ),
            );
            assert.equal(fixture.calls.translate, 2);
            await select(phrase);
            fixture.calls.outage = true;
            await click('run');
            await waitFor('#translations button');
            assert.ok(
                await panel.evaluate(`document.querySelector('#translations').textContent.includes('Сервис перевода временно недоступен') &&
                document.querySelectorAll('#translations button').length===1 &&
                document.querySelector('#translations button').textContent==='Повторить'`),
            );
            await shot('service-unavailable');
            assert.equal(fixture.calls.failedTranslations, 1);
            assert.equal(fixture.calls.lookup, 0);
            fixture.calls.outage = false;
            await clickSelector('#translations button');
            const rows = (expected) =>
                until('legacy multilingual response', () =>
                    panel.evaluate(
                        "Array.from(document.querySelectorAll('.translated'), node => node.innerText).join(',') === " +
                            JSON.stringify(expected),
                    ),
                );
            await rows('a new book,новая книга');
            await waitFor('.sense-retry');
            assert.ok(!(await visible('.sense-prepare')));
            assert.equal(fixture.calls.draft, 0);
            await shot('lookup-error');
            await clickSelector('.sense-retry');
            await waitFor('.sense-prepare');
            await shot('new-phrase');
            assert.equal(fixture.calls.translate, 4);
            for (const lang of ['en', 'ru']) {
                assert.ok(
                    await panel.evaluate(
                        `document.querySelectorAll('.reading-note').length===1 && document.querySelector('.reading-note').lang==='${lang}'`,
                    ),
                );
                await click('profiles');
                await clickSelector('.reading-language button:not([hidden])');
                await click('profiles');
            }
            assert.equal(fixture.calls.translate, 4);
            await waitFor('.sense-prepare');
            assert.equal(
                await panel.evaluate(`!!document.querySelector('#dictionary textarea, #save-meaning')`),
                false,
            );
            assert.equal(fixture.calls.draft, 0);
            assert.equal(fixture.collections.created, 0);
            assert.equal(fixture.collections.added, 0);
            await clickSelector('#selection .word:last-of-type');
            await rows('book,книга');
            await waitFor('.sense-list .sense-option');
            assert.ok(!(await visible('.sense-add')));
            await shot('word-from-phrase');
            await click('back-phrase');
            await rows('a new book,новая книга');
            await waitFor('.sense-prepare');
            assert.equal(fixture.calls.translate, 6);
            await select(word);
            await click('run');
            await until('account translation and notes', () =>
                panel.evaluate(
                    "document.querySelectorAll('.translated').length===2 && document.querySelectorAll('.translation p').length===1",
                ),
            );
            assert.equal(fixture.calls.personal, 6);
            assert.equal(fixture.calls.translate, 7);
            await click('sentence-toggle');
            await until('whole sentence in both languages', () =>
                panel.evaluate(
                    "document.querySelectorAll('.translated').length === 2 && document.getElementById('selection').textContent===" +
                        JSON.stringify(sentence),
                ),
            );
            await click('sentence-toggle');
            await until('selection restored', () =>
                panel.evaluate(
                    "document.querySelectorAll('.translated').length === 2 && document.getElementById('selection').textContent===" +
                        JSON.stringify(word),
                ),
            );
            await click('sentence-toggle');
            await click('sentence-toggle');
            await click('follow-site');
            await click('follow-site');
            assert.equal(fixture.calls.translate, 8);
            assert.equal(fixture.collections.added, 0);
            const switchFirst = async () => {
                await click('profiles');
                await clickSelector('.reading-language button:not([hidden])');
                await click('profiles');
            };
            await switchFirst();
            await until('explicit request for missing Russian senses', () =>
                panel.evaluate("document.querySelector('.sense-translate')?.textContent.includes('RU')"),
            );
            assert.ok(
                await panel.evaluate(
                    `!document.querySelector('#dictionary').textContent.includes('Other account language')`,
                ),
            );
            await shot('missing-russian');
            assert.equal(fixture.calls.senseRequests, undefined);
            await clickSelector('.sense-translate');
            await until('translated Russian definition', () =>
                panel.evaluate(
                    "Array.from(document.querySelectorAll('.sense-option .sense-name')).some(el=>el.textContent==='Книга')",
                ),
            );
            assert.equal(fixture.calls.senseRequests, 2);
            assert.equal(fixture.collections.added, 0);
            await shot('senses-ru');
            await switchFirst();
            await until('matching text is insufficient to confirm a dictionary meaning', () =>
                panel.evaluate(
                    `Array.from(document.querySelectorAll('.sense-option .sense-name')).some(el=>el.textContent==='Book') && !document.querySelector('.sense-add, .sense-context')`,
                ),
            );
            assert.ok(
                await panel.evaluate(`document.querySelector('.source-language').textContent.includes('Нидерландский') &&
                !/Из Pontix|Откуда эти значения|Other account language/.test(document.body.innerText)`),
            );
            await shot('senses-en');
            await panel.evaluate(
                "Array.from(document.querySelectorAll('.sense-option')).find(el=>el.querySelector('.sense-name').textContent==='Book').click()",
            );
            await waitFor('.sense-article .sense-add');
            assert.ok(
                await panel.evaluate(`document.querySelector('.sense-definition').textContent===${JSON.stringify(definition)} &&
                document.querySelector('.sense-description').textContent==='A collection of pages.' &&
                document.querySelector('.sense-example-translation').textContent==='I buy a new book.'`),
            );
            assert.equal(fixture.collections.created, 0);
            assert.equal(fixture.collections.added, 0);
            await shot('article-open');
            await shot('article-details', true);
            await panel.evaluate(`(()=>{
                const control = document.querySelector('.sense-add');
                window.articleY = control.getBoundingClientRect().top + document.querySelector('main').scrollTop;
                control.click(); control.click();
            })()`);
            await waitFor('.sense-saved');
            assert.ok(
                await panel.evaluate(`Math.abs(window.articleY-document.querySelector('.sense-saved').getBoundingClientRect().top-document.querySelector('main').scrollTop)<1 &&
                document.querySelector('.sense-definition')?.textContent===${JSON.stringify(definition)}`),
            );
            assert.equal(fixture.collections.added, 1);
            await shot('article-saved', true);
            await clickSelector('.sense-saved');
            await waitFor('.history-record .sense-article');
            await until('saved date and exact meaning', () =>
                panel.evaluate(
                    `document.querySelector('.history-record').innerText.includes('Добавлено') && document.querySelector('.history-record .sense-definition').textContent===${JSON.stringify(definition)}`,
                ),
            );
            await shot('record-direct');
            await click('history-back');
            await waitFor('.sense-saved');
            await click('sentence-toggle');
            await waitFor('.reading-note');
            await shot('whole-sentence');
            assert.ok(!(await visible('#dictionary button')));
            // Native scrolling from the previous view can dispatch one final
            // scroll event. Settle it before starting a new text selection.
            const settlePanel = async () => {
                await panel.evaluate(
                    'window.laidOut=false;requestAnimationFrame(()=>requestAnimationFrame(()=>window.laidOut=true))',
                );
                await until('panel laid out', () => panel.evaluate('window.laidOut'));
            };
            const selectNote = async () => {
                await settlePanel();
                await panel.evaluate(`(()=>{
                    const walker=document.createTreeWalker(document.querySelector('.reading-note'), NodeFilter.SHOW_TEXT);
                    while (walker.nextNode()) {
                        const node=walker.currentNode;
                        const start=node.data.indexOf('een boek');
                        if(start>=0){ document.getSelection().setBaseAndExtent(node,start,node,start+8); break; }
                    }
                })()`);
                await waitFor('#save-fragment');
            };
            const before = fixture.calls.lookup;
            await selectNote();
            assert.equal(fixture.calls.lookup, before);
            await click('save-fragment');
            await waitFor('.fragment-pop .sense-prepare');
            assert.equal(fixture.calls.draft, 0);
            assert.equal(fixture.collections.added, 1);
            await shot('fragment-new');
            await clickSelector('.fragment-pop .sense-prepare');
            await waitFor('.fragment-pop .sense-article .sense-add');
            assert.equal(fixture.calls.draft, 1);
            assert.equal(fixture.calls.draftTranslation, 1);
            assert.equal(fixture.calls.saveDraft, 0);
            assert.equal(fixture.collections.added, 1);
            assert.ok(
                await panel.evaluate(
                    `document.querySelector('.fragment-pop .sense-description')?.textContent==='A collection of printed or digital pages.' && document.querySelector('.fragment-pop .sense-example-translation')?.textContent==='I read a book.' && !document.querySelector('.fragment-pop textarea')`,
                ),
            );
            await shot('fragment-draft');
            await clickSelector('.fragment-pop .sense-add');
            await until('retry membership without recreating the article', () =>
                panel.evaluate(
                    "document.querySelector('.fragment-pop .sense-add')?.textContent==='Завершить добавление'",
                ),
            );
            assert.equal(fixture.calls.saveDraft, 1);
            assert.equal(fixture.collections.added, 1);
            await shot('fragment-retry');
            await clickSelector('.fragment-pop .sense-add');
            await waitFor('.fragment-pop .sense-saved');
            assert.equal(fixture.calls.saveDraft, 1);
            assert.equal(fixture.collections.added, 2);
            await shot('fragment-saved');
            const receiptDates = () =>
                worker.evaluate(async () => {
                    const local = await chrome.storage.local.get(null);
                    const receipts = Object.entries(local).find(([key]) =>
                        key.startsWith('readerRecent:'),
                    )?.[1];
                    return receipts?.map((row) =>
                        Object.keys(row).sort().join(',') === 'addedAt,entryId,listId' ? row.addedAt : null,
                    );
                });
            const dates = await receiptDates();
            assert.equal(dates.length, 2);
            assert.ok(dates.every(Number.isFinite));
            await clickSelector('.fragment-title button');
            await selectNote();
            await click('save-fragment');
            await waitFor('.fragment-pop .sense-saved');
            assert.ok(!(await visible('.fragment-pop .sense-add')));
            assert.equal(fixture.collections.added, 2);
            assert.deepEqual(await receiptDates(), dates);
            await clickSelector('.fragment-title button');
            await click('sentence-toggle');
            await waitFor('#dictionary .sense-saved');
            assert.equal(fixture.calls.translate, 8);
            console.log(
                'PASS explicit sense selection, persistent article, generated definition and translated example, duplicate prevention',
            );
            await click('settings');
            assert.ok(
                await panel.evaluate("!document.body.innerText.includes('Вернуть личные переводчики')"),
            );
            await click('recent');
            const waitForHistory = (count = 2) =>
                until('two recent entries with meanings', () =>
                    panel.evaluate(
                        `document.querySelectorAll('.history-entry .history-sense').length===${count}`,
                    ),
                );
            await waitForHistory();
            await shot('history');
            await click('history-today');
            await waitForHistory();
            await clickSelector('.history-entry');
            await waitFor('.history-record .sense-article');
            assert.ok(
                await panel.evaluate(
                    `document.querySelector('.history-record .sense-description')?.textContent==='A collection of printed or digital pages.'`,
                ),
            );
            await shot('history-record');
            await click('history-back');
            await waitForHistory();
            await clickSelector('.history-filters button[aria-expanded]');
            await panel.evaluate(`(()=>{
                const day=document.querySelector('.history-range input[type=date]');
                day.value='2000-01-01';day.dispatchEvent(new Event('change'));
            })()`);
            assert.equal(await visible('.history-entry'), false);
            await click('history-all');
            await waitForHistory();
            await click('history-back');
            await waitFor('#dictionary .sense-saved');
            await panel.evaluate("navigator.clipboard.readText=async()=>'bank';true");
            await click('paste-text');
            await until('ambiguous clipboard source', () =>
                panel.evaluate(
                    "document.querySelector('#paste-input')?.value==='bank' && document.querySelector('#translate-paste').disabled",
                ),
            );
            await shot('paste-ambiguous');
            assert.equal(fixture.calls.translate, 8);
            const chooseSource = () =>
                panel.evaluate(`(()=>{
                const source=document.querySelector('#paste-source');
                source.value='nl';source.dispatchEvent(new Event('change'));
            })()`);
            await chooseSource();
            await shot('paste-confirm');
            const beforePaste = fixture.calls.lookup;
            await click('translate-paste');
            await waitFor('#manual-lookup');
            await until('translated manual selection', () =>
                panel.evaluate(
                    "document.querySelectorAll('.translated').length===2 && document.querySelector('#selection').textContent==='bank'",
                ),
            );
            await shot('paste-result');
            assert.equal(fixture.calls.translate, 10);
            assert.equal(fixture.calls.lookup, beforePaste);
            assert.equal(fixture.actions.length, 0);
            assert.equal(fixture.collections.added, 2);
            assert.equal(await visible('.sense-add'), false);

            await click('manual-lookup');
            await waitFor('.sense-single .sense-add');
            await shot('paste-article', true);
            assert.equal(fixture.collections.added, 2);
            assert.ok(await panel.evaluate(`document.querySelector('.sense-name').textContent==='Bench'`));
            await clickSelector('.sense-single .sense-add');
            await waitFor('.sense-saved');
            await shot('paste-saved', true);
            assert.equal(fixture.collections.added, 3);
            assert.equal(fixture.actions.length, 0);
            const totalSaved = 3;
            const withPaste = await receiptDates();
            assert.equal(withPaste.length, totalSaved);
            assert.deepEqual(withPaste.slice(-2), dates);
            await click('edit-paste');
            await until('manual text preserved', () =>
                panel.evaluate(
                    "document.querySelector('#paste-input')?.value==='bank' && document.querySelector('#paste-source').value==='nl'",
                ),
            );
            assert.equal(await visible('.sense-saved, .sense-add'), false);
            await click('cancel-paste');
            await click('back-reading');
            await waitFor('#dictionary .sense-saved');
            await select('behoeft');
            await click('settings');
            await clickSelector('.theme-picker button[value=light]');
            await click('settings');
            await click('profiles');
            await clickSelector('.reading-language input[value=en]');
            await click('profiles');
            await click('run');
            await waitFor('.sense-single .sense-add');
            assert.ok(
                await panel.evaluate(`document.querySelector('#selection').textContent==='behoeft' &&
                document.querySelector('.source-language').textContent.includes('Инфинитив') &&
                document.querySelector('.source-language strong').textContent==='behoeven' &&
                document.querySelector('.sense-caption').textContent==='В этом тексте' &&
                document.querySelector('.usual').textContent.includes('нуждаться') &&
                document.querySelector('.reading-note').textContent.includes('niet') &&
                !document.querySelector('.reading-note').textContent.includes('**')`),
            );
            await shot('contextual-verb');
            await shot('contextual-verb-action', true);
            await click('settings');
            await clickSelector('.theme-picker button[value=dark]');
            await click('settings');
            await shot('contextual-verb-dark');
            await shot('contextual-verb-dark-action', true);
            await panel.evaluate("document.querySelector('.sense-single .sense-name').click()");
            await waitFor('.sense-option .sense-context');
            assert.ok(
                await panel.evaluate("document.querySelector('.sense-option .sense-name').textContent.includes('обязанным')"),
            );
            await shot('contextual-verb-all');
            assert.ok(await panel.evaluate(`(() => {
                const last = document.querySelectorAll('.sense-option')[1];
                const top = last.getBoundingClientRect().top;
                last.click();
                const opened = document.querySelector('.sense-article');
                const label = opened.querySelector('.sense-brand');
                const animated = opened.parentElement.getAnimations().length > 0;
                return Math.abs(opened.getBoundingClientRect().top - top) < 1 &&
                    label?.textContent === '2000nl' && label.firstChild.textContent === '2000' &&
                    label.lastElementChild?.textContent === 'nl' &&
                    getComputedStyle(label).color !== getComputedStyle(label.lastElementChild).color &&
                    getComputedStyle(label.lastElementChild).color === getComputedStyle(opened.querySelector('.sense-add')).color &&
                    animated !== matchMedia('(prefers-reduced-motion: reduce)').matches;
            })()`));
            await until('expansion completes', () => panel.evaluate(
                "document.querySelector('.sense-article').parentElement.getAnimations().length === 0",
            ));
            await until('action revealed without scrolling manually', () =>
                panel.evaluate(`document.querySelector('.sense-add').getBoundingClientRect().bottom <=
                    document.querySelector('main').getBoundingClientRect().bottom + 1`),
            );
            await clickSelector('.sense-more');
            await waitFor('.sense-option');
            await select('koffi');
            await click('run');
            await waitFor('.sense-single .sense-saved');
            assert.ok(
                await panel.evaluate(`document.querySelector('#selection').textContent==='koffi' &&
                document.querySelector('.source-language strong').textContent==='koffie' &&
                !document.querySelector('.sense-prepare') && document.querySelector('.sense-caption').textContent!=='В этом тексте'`),
            );
            await shot('historical-spelling');
            await panel.evaluate("document.querySelector('.sense-single .sense-name').click()");
            await waitFor('.sense-single .sense-option');
            await clickSelector('.sense-single .sense-option');
            await waitFor('.sense-single .sense-saved');
            assert.deepEqual(await receiptDates(), withPaste);
            assert.equal(fixture.collections.added, totalSaved);
            assert.equal(fixture.calls.translate, 12);
            await select('Batavus—dan houd');
            await click('run');
            await waitFor('#expand-clause');
            await waitFor('.translated');
            assert.ok(
                await panel.evaluate("document.querySelector('.translated').textContent.endsWith('…')"),
            );
            await shot('scope-exact');
            await click('expand-clause');
            await waitFor('#original-only');
            await waitFor('.literal');
            assert.ok(
                await panel.evaluate(`document.querySelector('.clause-original').textContent==='Batavus—dan houd' &&
                document.querySelector('#selection').textContent==='dan houd ik u voor een leugenaar'`),
            );
            await shot('scope-clause');
            await settlePanel();
            assert.equal(fixture.calls.expression, undefined);
            await clickSelector('.reading-note .expression-link');
            await waitFor('.fragment-pop .sense-article .sense-add');
            assert.equal(fixture.calls.expression, 1);
            assert.ok(
                await panel.evaluate(`document.querySelector('.fragment-title strong').textContent==='Iemand voor … houden' &&
                !document.querySelector('.fragment-pop .sense-lemma') &&
                document.querySelector('.fragment-pop .sense-example-translation').textContent==='Я принял его за врача.'`),
            );
            await shot('scope-expression');
            assert.equal(fixture.collections.added, totalSaved);
            await clickSelector('.fragment-title button');
            await click('original-only');
            await waitFor('#expand-clause');
            assert.equal(fixture.calls.translate, 14);
            await click('sentence-toggle');
            await waitFor('#selection mark');
            await waitFor('.translated');
            assert.equal(
                await panel.evaluate(
                    "Array.from(document.querySelectorAll('#selection mark'),el=>el.textContent).join('')==='Batavus—dan houd'",
                ),
                true,
            );
            await shot('scope-whole');
            await click('sentence-toggle');
            await waitFor('#expand-clause');
            assert.equal(fixture.calls.translate, 15);
            // The sentence detector abstains although the selected phrase was recognized.
            await panel.evaluate(`(() => {
                window.detectBefore = chrome.i18n.detectLanguage;
                chrome.i18n.detectLanguage = async text => text === 'forensisch onderzoek verricht'
                    ? {isReliable:true, languages:[{language:'nl',percentage:99}]}
                    : {isReliable:false, languages:[{language:'und',percentage:20}]};
            })()`);
            await select('forensisch onderzoek verricht');
            await click('run');
            await waitFor('.sense-original');
            assert.ok(await panel.evaluate(`
                document.querySelector('.sense-lemma').textContent === 'forensisch onderzoek verrichten' &&
                document.querySelector('.reading-note em').textContent === 'verricht' &&
                document.querySelector('.reading-note strong').textContent === '«провели»' &&
                getComputedStyle(document.querySelector('.tag')).verticalAlign === 'baseline' &&
                getComputedStyle(document.querySelector('.tag')).fontStyle === 'italic'`));
            await shot('research-phrase');
            await click('sentence-toggle');
            await waitFor('#selection mark');
            await waitFor('.reading-note');
            assert.ok(await panel.evaluate(`
                document.querySelector('#selection').lang === 'nl' &&
                document.querySelector('.source-language').textContent === 'Нидерландский' &&
                document.querySelector('.reading-note em').textContent === 'uitvoerig'`));
            await shot('research-sentence');
            await click('sentence-toggle');
            await waitFor('.sense-original');
            await clickSelector('.sense-original');
            await waitFor('.sense-prepare');
            assert.ok(!(await visible('.sense-lemma')));
            await panel.evaluate('chrome.i18n.detectLanguage = window.detectBefore;true');
            assert.equal(fixture.collections.added, totalSaved);
            console.log(
                'PASS contextual verb, spelling, explicit scope changes, exact highlight, cached return',
            );
            const previousTranslations = fixture.calls.translate;
            await select('коса');
            await until('same-language action', () => panel.evaluate("document.querySelector('#run')?.textContent === 'Объяснить'"));
            await click('run');
            await waitFor('.translated');
            await waitFor('.sense-prepare');
            assert.ok(await panel.evaluate(`
                document.querySelector('.tag').textContent === 'Толкование' &&
                document.querySelector('.translated').textContent.includes('полоса суши') &&
                document.querySelector('.reading-note').lang === 'ru' &&
                !document.querySelector('.literal,.usual')`));
            await shot('russian-definition');
            await clickSelector('.ask-toggle');
            assert.equal(fixture.calls.questions, undefined);
            const ask = async text => panel.evaluate(`(() => {
                const f = document.querySelector('.ask-form');
                const field = f.querySelector('textarea');
                field.value = ${JSON.stringify(text)};
                field.dispatchEvent(new Event('input'));
                f.requestSubmit();
                f.requestSubmit();
                return true;
            })()`);
            await ask('А где она находится?');
            await waitFor('.ask-answer');
            assert.equal(fixture.calls.questions, 1);
            await ask('Повторить');
            await waitFor('.ask-error:not(:empty)');
            assert.ok(await panel.evaluate(`document.querySelector('.ask-form textarea').value==='Повторить'`));
            await clickSelector('.ask-send');
            await until('two answers', () => panel.evaluate("document.querySelectorAll('.ask-answer').length===2"));
            assert.ok(await panel.evaluate(`document.querySelector('.ask-form').getBoundingClientRect().bottom <= innerHeight + 1`));
            await shot('discussion');
            await click('settings');
            await language('nl');
            await shot('preferences-signed');
            await click('settings');
            assert.ok(await panel.evaluate(`document.querySelector('.ask-toggle').textContent === 'Gesprek inklappen' &&
                document.querySelector('.tag').textContent === 'Betekenis' &&
                document.querySelector('.translated').textContent.includes('полоса суши') &&
                document.querySelector('.ask-question').textContent === 'А где она находится?'`));
            await shot('discussion-nl');
            await click('settings');
            await language('ru');
            await click('settings');
            await clickSelector('.ask-toggle');
            assert.ok(!(await visible('.ask-form')));
            await clickSelector('.ask-toggle');
            await waitFor('.ask-answer');
            assert.equal(fixture.calls.questions, 3);
            assert.equal(fixture.calls.translate, previousTranslations + 1);
            await select(word);
            await click('settings');
            await click('my-languages');
            await clickSelector('.favorite-languages input[value=nl]');
            await click('profiles');
            await clickSelector('.reading-language input[value=nl]');
            await click('profiles');
            await click('run');
            await waitFor('.reading-note');
            await switchFirst();
            await until('Dutch definition first, Russian translation second', () => panel.evaluate(`
                document.querySelector('.translation').dataset.target === 'nl' &&
                document.querySelector('.tag').textContent === 'NL · Толкование' &&
                document.querySelector('.reading-note')?.lang === 'nl' &&
                document.querySelector('.translation[data-target=ru] .translated')?.textContent === 'книга' &&
                !!document.querySelector('.sense-option') && !document.querySelector('.sense-translate')`));
            await shot('dutch-definition');
            await click('settings');
            await language('en');
            await click('settings');
            assert.ok(await panel.evaluate(`(() => {
                const [a,b] = document.querySelectorAll('.translation .tag');
                return a.textContent === 'NL · Definition' && b.textContent === 'RU · Translation' &&
                    getComputedStyle(a).font === getComputedStyle(b).font;
            })()`));
            await shot('dutch-definition-en');
            await click('settings');
            await language('ru');
            await click('settings');
            assert.ok(!(await visible('.ask-answer, .ask-toggle')));
            await click('profiles');
            await clickSelector('.reading-language input[value=ru]');
            await click('profiles');
            await waitFor('.sense-option');
            assert.ok(await panel.evaluate(`
                document.querySelectorAll('.translation').length === 1 &&
                document.querySelector('.tag').textContent === 'Толкование' &&
                document.querySelector('.sense-option').textContent.includes('reservering')`));
            assert.equal(fixture.calls.translate, previousTranslations + 2);
            await select('behoeft');
            await click('profiles');
            await clickSelector('.reading-language input[value=ru]');
            await clickSelector('.reading-language input[value=nl]');
            await click('profiles');
            await select(word);
            await click('profiles');
            await clickSelector('.reading-language input[value=en]');
            await click('profiles');
            await switchFirst();
            await click('settings');
            await click('recent');
            await waitForHistory(totalSaved);
            await worker.evaluate(() => chrome.storage.local.remove('pontix2000nlConnectSession'));
            await until('external sign-out clears the account list and restores consent', () =>
                panel.evaluate(
                    "document.body.dataset.connected==='false' && !document.querySelector('.history-entry') && !!document.querySelector('#run')",
                ),
            );
            assert.equal(fixture.calls.personal, 6);
            await web.evaluate(() => {
                history.replaceState(null, '', '#mode=read_book');
                const frame = document.createElement('iframe');
                frame.id = 'other-frame';
                frame.sandbox = 'allow-popups allow-scripts allow-popups-to-escape-sandbox';
                const wrapper = document.createElement('div'),
                    overlay = document.createElement('div');
                overlay.id = 'book-selection-bar-overlay';
                overlay.tabIndex = 0;
                overlay.textContent = 'Selection';
                wrapper.append(frame);
                // Emulate Calibre showing and focusing its own toolbar before
                // the worker confirms the document. No selected text crosses the frame.
                window.addEventListener('message', (event) => {
                    if (event.source === frame.contentWindow && event.data === 'showToolbar') overlay.focus();
                });
                frame.srcdoc =
                    '<body class=calibre-viewer-paginated><p>Dit is een <b>boek</b> dat je <em>leest</em>.</p>' +
                    '<script>document.onselectionchange=()=>{if(!getSelection().isCollapsed) parent.postMessage("showToolbar","*")}</script></body>';
                document.body.replaceChildren(wrapper, overlay);
            });
            const child = web.frameLocator('iframe');
            await child.locator('b').dblclick();
            await until('Calibre toolbar focus', () =>
                web.evaluate(() => document.activeElement.id === 'book-selection-bar-overlay'),
            );
            await web.waitForTimeout(350);
            assert.ok(await panel.evaluate("document.querySelector('#selection').textContent!=='boek'"));
            await web.locator('iframe').evaluate((f) => (f.id = 'read-book-iframe-1'));
            for (const [tag, text] of [
                ['em', 'leest'],
                ['b', 'boek'],
            ]) {
                await child.locator(tag).dblclick();
                await until('isolated book selection with sentence', () =>
                    panel.evaluate(
                        `document.querySelector('#selection').textContent==='${text}' && !!document.querySelector('#sentence-toggle') && document.querySelector('#follow-site').getAttribute('aria-checked')==='false'`,
                    ),
                );
            }
            await panel.evaluate(
                `Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>'  een nieuw boek  '},configurable:true});true`,
            );
            await click('paste-text');
            await until('preview pasted text', () =>
                panel.evaluate("document.querySelector('#paste-input')?.value==='een nieuw boek'"),
            );
            assert.equal(fixture.calls.personal, 6);
            if (await visible('#paste-source')) await chooseSource();
            await click('translate-paste');
            await until('explicit clipboard translation', () => fixture.calls.personal === 8);
            assert.ok(
                await panel.evaluate(
                    "document.querySelector('#selection').textContent==='een nieuw boek' && !document.querySelector('#sentence-toggle, #follow-site, #save-meaning')",
                ),
            );
            console.log('PASS isolated book selection, quick languages, themes, explicit paste');
            fixture.check();
            console.log(
                'PASS guest, temporary site access, stop, login, server translation, comments, explicit save, saved list',
            );
            panel.close();
            return;
        }
        await select(word);
        assert.equal(fixture.calls.lookup, 0);
        await click('run');
        await until('dictionary meaning', () => resultIncludes(definition));
        await until('provider translations', () => fixture.calls.personal === 2);
        console.log('Read-only lookup and two providers');
        await clickSelector('[data-learn]');
        await until('one learning change', () => fixture.actions.includes('start-learning'));
        await until('existing membership', () =>
            panel.evaluate(
                "document.querySelector('[data-collect]')?.disabled && !!document.querySelector('[data-grade]')",
            ),
        );
        console.log('Added to a private collection and started learning');
        await clickSelector('[data-grade="remember"]');
        await until('one grade', () => fixture.actions.includes('success'));
        await until('reloaded meaning', () =>
            panel.evaluate("!!document.querySelector('[data-collect]:disabled')"),
        );
        assert.deepEqual(fixture.actions, ['start-learning', 'success']);
        assert.equal(fixture.collections.created, 1);
        assert.equal(fixture.collections.added, 1);
        await click('recent');
        await until('saved definition', () =>
            panel.evaluate(
                "document.getElementById('recent-entries').textContent.includes(" +
                    JSON.stringify(definition) +
                    ')',
            ),
        );
        assert.ok(
            await worker.evaluate(async () => {
                const store = await chrome.storage.local.get(null);
                const receipts = Object.entries(store).find(([key]) => key.startsWith('readerRecent:'))?.[1];
                return (
                    receipts?.length === 1 &&
                    Object.keys(receipts[0]).sort().join(',') === 'addedAt,entryId,listId'
                );
            }),
        );
        await panel.evaluate(
            "const filter=document.querySelector('[aria-label=\"Период добавления\"]');filter.value='day';filter.dispatchEvent(new Event('change')); const date=document.querySelector('input[type=date]');date.value='2000-01-01';date.dispatchEvent(new Event('change'))",
        );
        await until('earlier date excludes new entry', () =>
            panel.evaluate("!document.querySelector('.recent-entry')"),
        );
        await click('home');
        await select(phrase);
        await click('connect-lookup');
        await click('generate-entry');
        await click('save-generated');
        await until(
            'saved AI meaning',
            () => fixture.collections.added === 2 && resultIncludes(draftDefinition),
        );
        assert.equal(fixture.calls.saveDraft, 1);
        assert.equal(fixture.collections.added, 2);
        await clickSelector('#selection .word:last-of-type');
        await until('word rediscovered from phrase', () => resultIncludes(definition));
        assert.equal(fixture.collections.added, 2);
        console.log('Recent additions, date, draft confirmation, word within a phrase');
        await click('auto-site');
        await click('allow-site');
        await until('auto translates with consent', () => fixture.calls.personal === 4);
        await click('auto-site');
        await web.evaluate(() => {
            const frame = document.createElement('iframe');
            frame.srcdoc =
                '<html lang="nl"><meta charset="utf-8"><p>In de tuin staat een <em>boom</em>.</p></html>';
            frame.id = 'reader';
            document.body.append(frame);
        });
        const child = web.frameLocator('#reader').locator('em');
        await child.dblclick();
        await until('reader context', () =>
            panel.evaluate(
                "document.getElementById('selection').textContent==='boom' && document.getElementById('sentence').textContent.includes('In de tuin')",
            ),
        );
        await click('settings');
        await panel.evaluate(
            "document.getElementById('theme').value='dark';document.getElementById('theme').dispatchEvent(new Event('change'))",
        );
        await until('night theme', () => panel.evaluate("document.documentElement.dataset.theme==='dark'"));
        await click('connect-session');
        await until('revoke', () => fixture.calls.revoke === 1);
        if (companion)
            assert.equal(
                await companion.evaluate(
                    async () => (await chrome.storage.local.get('isolationProbe')).isolationProbe,
                ),
                true,
            );
        panel.close();
        console.log(
            'PASS native Reader, PKCE, selected word, dictionary, collection, learning, review, same-origin frame, theme, logout',
        );
    } finally {
        if (ctx) await ctx.close();
        await new Promise((resolve) => fixture.server.close(resolve));
        fs.rmSync(dir, { recursive: true, force: true });
        fixture.check();
    }
}
run().catch((e) => {
    console.error(e.message.slice(0, 200));
    process.exitCode = 1;
});
