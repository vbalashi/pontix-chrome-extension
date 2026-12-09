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

const origin = 'https://2000.dilum.io';
const article = 'http://pontix.test/';
const word = 'boek';
const phrase = 'een nieuw boek';
const sentence = 'Zij leest een nieuw boek.';
const definition = 'Een verzameling bladzijden.';
const translation = 'a new book';

async function until(label, check) {
    const deadline = Date.now() + 15000;
    do {
        const value = await check();
        if (value) return value;
        await delay(80);
    } while (Date.now() < deadline);
    throw new Error('Timed out waiting for ' + label);
}

function fixtureServer(dir) {
    const key = path.join(dir, 'key.pem');
    const cert = path.join(dir, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
        '-subj', '/CN=2000.dilum.io', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const calls = { authorize: 0, approve: 0, exchange: 0, lookup: 0, translate: 0, revoke: 0, personal: 0 };
    const tokens = { access_token: randomUUID(), refresh_token: randomUUID() };
    let grant;
    let failure;
    const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, async (req, res) => {
        try {
            const url = new URL(req.url, origin);
            const json = payload => {
                res.setHeader('content-type', 'application/json');
                res.end(JSON.stringify(payload));
            };
            if (req.headers.host === 'translate.googleapis.com') {
                const query = url.searchParams.get('q');
                if (query === phrase || query === word) calls.personal++;
                res.setHeader('access-control-allow-origin', '*');
                json([[['Personal fixture result', query]]]);
                return;
            }
            if (url.pathname === '/connect/authorize') {
                const args = url.searchParams;
                assert.equal(args.get('response_type'), 'code');
                assert.equal(args.get('code_challenge_method'), 'S256');
                assert.equal(args.get('client_id'), 'pontix_chrome');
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
            assert.equal(req.method, 'POST');
            let raw = '';
            for await (const chunk of req) raw += chunk;
            const body = JSON.parse(raw);
            if (url.pathname === '/api/connect/token') {
                calls.exchange++;
                assert.equal(calls.approve, 1);
                assert.equal(body.grant_type, 'authorization_code');
                assert.equal(body.client_id, 'pontix_chrome');
                assert.equal(body.redirect_uri, grant.callback);
                assert.equal(body.code, grant.code);
                assert.ok(createHash('sha256').update(body.code_verifier).digest('base64url') === grant.challenge);
                json({ ...tokens, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'Bearer',
                    scope: 'platform:read platform:write offline_access' });
                return;
            }
            if (url.pathname === '/api/connect/revoke') {
                calls.revoke++;
                json({ revoked: true });
                return;
            }
            assert.ok(req.headers.authorization === 'Bearer ' + tokens.access_token, 'same fixture access token');
            if (url.pathname === '/api/platform/v1/lookup') {
                calls.lookup++;
                assert.equal(body.query, word);
                assert.equal(body.contextText, sentence);
                const content = { headword: word, summary: { definition }, meanings: [{ definition }], sections: [{ kind: 'meaning', text: definition }] };
                json({ query: word, items: [{ entry: { id: 'fixture-entry', languageCode: 'nl', headword: word, content } }] });
                return;
            }
            if (url.pathname === '/api/platform/v1/text-translation') {
                calls.translate++;
                assert.equal(body.text, phrase);
                assert.equal(body.contextText, sentence);
                assert.equal(body.purpose, 'pontix-phrase');
                assert.equal(body.targetLanguageCode, undefined);
                json({ status: 'ready', translatedText: translation, targetLanguageCode: 'en', translationId: 'fixture' });
                return;
            }
            throw new Error('Unexpected fixture route');
        } catch (error) {
            failure ??= error;
            res.writeHead(400).end();
        }
    });
    return { server, calls, check: () => { if (failure) throw failure; } };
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
                '--host-resolver-rules=MAP 2000.dilum.io 127.0.0.1:' + port + ', MAP translate.googleapis.com 127.0.0.1:' + port + ', MAP * ~NOTFOUND, EXCLUDE localhost',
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
        const click = async id => {
            await until(id + ' enabled', () => panel.evaluate(`!!document.querySelector('#${id}:enabled') && document.querySelector('#${id}').checkVisibility()`));
            await panel.evaluate(`document.getElementById('${id}').click()`);
        };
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
        await until('connected session', () => panel.evaluate("document.getElementById('connect-sign-out')?.checkVisibility()"));
        await web.bringToFront();
        await select(word);
        assert.equal(fixture.calls.lookup, 0);
        await click('connect-lookup');
        await until('dictionary definition', () => panel.evaluate(`document.getElementById('connect-result').textContent.includes(${JSON.stringify(definition)})`));
        panel.close();
        await worker.evaluate(id => chrome.sidePanel.close({ windowId: id }), windowId);
        await until('panel closed', () => worker.evaluate(async () => !(await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length));
        panel = await openPanel();
        await until('restored session', () => panel.evaluate("document.getElementById('connect-sign-out')?.checkVisibility()"));
        await select(phrase);
        assert.equal(fixture.calls.translate, 0);
        await click('connect-translate');
        await until('translated phrase', () => panel.evaluate(`document.getElementById('connect-result').textContent.includes(${JSON.stringify(translation)})`));
        await click('connect-sign-out');
        await until('disconnected', () => panel.evaluate("document.getElementById('connect-sign-in')?.checkVisibility()"));
        await until('revoke', () => fixture.calls.revoke === 1);
        assert.equal(fixture.calls.personal, 0);
        await panel.evaluate("const picker = document.getElementById('translation-service'); picker.value = 'personal'; picker.dispatchEvent(new Event('change'))");
        await until('personal provider result', () => panel.evaluate("document.getElementById('personal-providers').checkVisibility() && document.getElementById('personal-providers').textContent.includes('Personal fixture result')"));
        panel.close();
        assert.deepEqual(fixture.calls, { authorize: 1, approve: 1, exchange: 1, lookup: 1, translate: 1, revoke: 1, personal: 1 });
        console.log('PASS: native Chrome side panel, one PKCE grant, dictionary lookup, restored session, contextual translation, disconnect, optional personal provider.');
    } finally {
        if (ctx) await ctx.close();
        await new Promise(resolve => fixture.server.close(resolve));
        fs.rmSync(dir, { recursive: true, force: true });
        fixture.check();
    }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
