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
    definition,
    phrase,
    draftDefinition,
} = require('./connect-panel.cjs');
const origin = 'https://app.2000nl.app';
async function run() {
    assert.ok(process.env.CHROME_BINARY, 'Set CHROME_BINARY to the Chrome for Testing executable');
    const build = path.resolve(process.env.READER_BUILD || '.build/reader');
    assert.ok(fs.existsSync(path.join(build, 'manifest.json')), 'Run npm run package:reader first');
    const stable = process.env.READER_COMPANION_BUILD && path.resolve(process.env.READER_COMPANION_BUILD);
    const extensionPaths = stable ? stable + ',' + build : build;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pontix-connect-'));
    const profile = path.join(dir, 'profile');
    const fixture = fixtureServer(dir, true);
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
        const worker = await findWorker('odbdniaogfjdkaalmomnjmlnpphhcnad');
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
            'https://odbdniaogfjdkaalmomnjmlnpphhcnad.chromiumapp.org/',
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
                    '<html lang="nl"><p>Hij kocht een nieuw boek. ' +
                    sentence +
                    ' ' +
                    longSentence +
                    '</p></html>',
            }),
        );
        await web.goto(article);
        await helper.goto(worker.url().replace('background.js', 'html/sidebar.html?launcher'));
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
        async function clickSelector(selector) {
            const button = `document.querySelector(${JSON.stringify(selector)})`;
            await until(selector + ' enabled', () =>
                panel.evaluate(`${button}?.matches(':enabled') && ${button}.checkVisibility()`),
            );
            await panel.evaluate(`${button}.click()`);
        }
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
                await worker.evaluate(async () => {
                    const { readerPreferences: p } = await chrome.storage.local.get('readerPreferences');
                    return (
                        p.readingHome === true &&
                        p.profiles[0].name === 'Custom' &&
                        Object.keys(p.sites).length === 0
                    );
                }),
            );
            await click('my-languages');
            await clickSelector('.favorite-languages input[value=fr]');
            await click('profiles');
            assert.equal(
                await panel.evaluate(
                    "Array.from(document.querySelectorAll('.reading-language input'), n => n.value).join(',')",
                ),
                'ru,en,de,fr',
            );
            await clickSelector('.manage-languages');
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
            assert.ok(await panel.evaluate("document.body.innerText.includes('вручную')"));
            await panel.evaluate("navigator.clipboard.readText=async()=>'second copy'");
            await click('paste-text');
            assert.ok(await panel.evaluate("document.querySelector('textarea').value==='second copy'"));
            await click('home');
            await panel.evaluate("navigator.clipboard.readText=async()=>{throw Error('denied')}");
            await click('empty-paste');
            assert.ok(
                await panel.evaluate(
                    "document.activeElement.matches('textarea') && document.querySelector('#translate-paste').disabled",
                ),
            );
            await click('home');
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
            await click('profiles');
            await until('only presentation saved', () =>
                worker.evaluate(async () => {
                    const prefs = (await chrome.storage.local.get('readingHome')).readingHome;
                    return (
                        prefs?.targets?.join(',') === 'en,ru' &&
                        prefs.favorites.join(',') === 'ru,en,de' &&
                        Object.keys(prefs).sort().join(',') === 'favorites,targets,theme'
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
            'pontix_chrome_reader_test',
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
        if (process.env.READER_ACCESS_SMOKE) {
            await select(word);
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
            await click('run');
            const rows = (expected) =>
                until('legacy multilingual response', () =>
                    panel.evaluate(
                        "Array.from(document.querySelectorAll('.translated'), node => node.innerText).join(',') === " +
                            JSON.stringify(expected),
                    ),
                );
            await rows('phrase en,phrase ru');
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
            await click('save-meaning');
            await until('exact translation preview', () =>
                panel.evaluate("document.querySelector('#dictionary textarea')?.value==='phrase en'"),
            );
            assert.equal(fixture.calls.translate, 4);
            assert.equal(fixture.collections.added, 0);
            await clickSelector('#selection .word:last-of-type');
            await rows('word en,word ru');
            await click('back-phrase');
            await rows('phrase en,phrase ru');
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
            assert.equal(fixture.calls.lookup, 1);
            assert.equal(fixture.collections.added, 0);
            const switchFirst = async () => {
                await click('profiles');
                await clickSelector('.reading-language button:not([hidden])');
                await click('profiles');
            };
            await switchFirst();
            await click('save-meaning');
            await until('explicit request for missing Russian senses', () =>
                panel.evaluate("document.querySelector('#translate-meanings')?.textContent.includes('RU')"),
            );
            assert.ok(
                await panel.evaluate(
                    `!document.querySelector('#dictionary').textContent.includes('Other account language')`,
                ),
            );
            assert.equal(fixture.calls.senseRequests, undefined);
            await click('translate-meanings');
            await until('translated Russian definition', () =>
                panel.evaluate(
                    "document.querySelector('.reading-choice .sense-name')?.textContent==='книга'",
                ),
            );
            assert.equal(fixture.calls.senseRequests, 2);
            assert.equal(fixture.collections.added, 0);
            await switchFirst();
            await click('save-meaning');
            await until('contextual collection choice', () =>
                panel.evaluate("document.querySelector('.reading-choice .sense-name')?.textContent==='book'"),
            );
            assert.ok(
                await panel.evaluate(`document.querySelector('.source-language').textContent==='Нидерландский' &&
                document.querySelector('.collect-title').textContent.includes('Из Pontix · NL') &&
                document.querySelector('.sense-source').textContent==='Example NL' &&
                !!document.querySelector('.other-meanings:not([open]) .reading-choice') &&
                !document.body.innerText.includes('Other account language')`),
            );
            await clickSelector('.reading-choice');
            await until('one explicit save', () => fixture.collections.added === 1);
            await click('sentence-toggle');
            const selectNote = async () => {
                await panel.evaluate(`(()=>{
                    const node=document.querySelector('.reading-note').firstChild;
                    const start=node.data.indexOf('een boek');
                    document.getSelection().setBaseAndExtent(node,start,node,start+8);
                })()`);
                await until('fragment button', () =>
                    panel.evaluate("!!document.getElementById('save-fragment')"),
                );
            };
            const before = fixture.calls.lookup;
            await selectNote();
            assert.equal(fixture.calls.lookup, before);
            await click('save-fragment');
            await until('fragment preview', () =>
                panel.evaluate(
                    "document.querySelector('.fragment-pop textarea')?.value===" + JSON.stringify(sentence),
                ),
            );
            assert.equal(fixture.collections.added, 1);
            await click('confirm-meaning');
            await until('new personal meaning', () =>
                panel.evaluate(
                    "document.querySelector('.fragment-pop').innerText.includes('Сохранено в 2000nl')",
                ),
            );
            assert.equal(fixture.collections.added, 2);
            await clickSelector('.fragment-title button');
            await selectNote();
            await click('save-fragment');
            await clickSelector('.fragment-pop .reading-choice');
            await until('same saved meaning', () =>
                panel.evaluate("document.querySelector('.fragment-pop').innerText.includes('уже в 2000nl')"),
            );
            assert.equal(fixture.collections.added, 2);
            await clickSelector('.fragment-title button');
            await click('sentence-toggle');
            assert.equal(fixture.calls.translate, 8);
            console.log(
                'PASS first-language notes, quote from comment, personal entry, duplicate prevention',
            );
            await click('settings');
            assert.ok(
                await panel.evaluate("!document.body.innerText.includes('Вернуть личные переводчики')"),
            );
            await click('recent');
            await until('local list', () =>
                panel.evaluate("!!document.querySelector('.reading-entry strong')"),
            );
            assert.equal(fixture.actions.length, 0);
            await worker.evaluate(() => chrome.storage.local.remove('pontix2000nlConnectSession'));
            await until('external sign-out clears the account list and restores consent', () =>
                panel.evaluate(
                    "document.body.dataset.connected==='false' && !document.querySelector('.reading-entry') && !!document.querySelector('#run')",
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
                panel.evaluate(
                    "document.querySelector('textarea').value==='een nieuw boek' && !document.querySelector('#translate-paste').disabled",
                ),
            );
            assert.equal(fixture.calls.personal, 6);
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
            frame.srcdoc = '<html lang="nl"><p>In de tuin staat een <em>boom</em>.</p></html>';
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
