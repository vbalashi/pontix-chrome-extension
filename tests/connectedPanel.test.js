const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const src = path.join(__dirname, '../src');
const html = fs.readFileSync(path.join(src, 'html/sidebar.html'), 'utf8');
const code = fs.readFileSync(path.join(src, 'scripts/connectedPanel.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function openPanel(send, preferences = {}) {
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const window = dom.window;
    window.chrome = {
        runtime: { sendMessage: send },
        storage: { local: {
            get: async key => ({ [key]: preferences[key] }),
            set: async items => Object.assign(preferences, items),
        } },
    };
    window.eval(code);
    const panel = window.createConnectedPanel(() => {});
    await panel.initialize();
    await tick();
    return { dom, panel, byId: id => window.document.getElementById(id) };
}

test('reuses one session for explicit dictionary and contextual translation requests', async () => {
    let connected = false;
    const send = jest.fn(async message => {
        switch (message.action) {
            case 'connect2000nl': connected = true; break;
            case 'disconnect2000nl': connected = false; break;
            case 'platformLookup':
                return { success: true, result: { items: [{ headword: 'bank', definition: 'geld < krediet', partOfSpeech: 'noun' }] } };
            case 'platformTextTranslation':
                return { success: true, result: { status: 'ready', translatedText: 'translated phrase' } };
        }
        return { success: true, session: { connected } };
    });
    const { dom, panel, byId } = await openPanel(send);
    try {
        expect(byId('translation-service').value).toBe('2000nl');
        panel.setSelection('bank', 'Een bank.');
        expect(byId('connect-lookup').disabled).toBe(true);
        byId('connect-sign-in').click();
        await tick();
        expect(send.mock.calls.map(([m]) => m.action)).toEqual(['get2000nlSession', 'connect2000nl']);
        byId('connect-lookup').click();
        await tick();
        expect(byId('connect-result').textContent).toContain('geld < krediet');
        panel.setSelection('de bank', 'Daar staat de bank.');
        expect(byId('connect-result').textContent).toBe('');
        byId('connect-translate').click();
        await tick();
        expect(byId('connect-result').textContent).toBe('translated phrase');
        expect(send.mock.calls.slice(-2).map(([m]) => m)).toEqual([
            { version: 1, action: 'platformLookup', query: 'bank', languageCode: 'nl', contextText: 'Een bank.' },
            { version: 1, action: 'platformTextTranslation', text: 'de bank', contextText: 'Daar staat de bank.' },
        ]);
        byId('connect-sign-out').click();
        await tick();
        expect(byId('connect-result').textContent).toBe('');
        expect(byId('connect-translate').disabled).toBe(true);
    } finally { dom.window.close(); }
});

test('restores personal provider preference without changing provider keys or sending a selection', async () => {
    const preferences = { translatorSecrets: { apiKeys: { deepl: 'fixture' } } };
    const send = jest.fn(async () => ({ success: true, session: { connected: true } }));
    const first = await openPanel(send, preferences);
    first.byId('translation-service').value = 'personal';
    first.byId('translation-service').dispatchEvent(new first.dom.window.Event('change'));
    first.dom.window.close();
    const next = await openPanel(send, preferences);
    try {
        expect(next.panel.personalProvidersEnabled()).toBe(true);
        expect(next.byId('connect-panel').hidden).toBe(true);
        next.panel.setSelection('word', 'sentence');
        expect(send.mock.calls.map(([m]) => m.action)).toEqual(['get2000nlSession', 'get2000nlSession']);
        expect(preferences.translatorSecrets.apiKeys.deepl).toBe('fixture');
    } finally { next.dom.window.close(); }
});

test('changing selection discards a late result and cancels pending translation retries', async () => {
    let deliver;
    const send = jest.fn(message => {
        if (message.action === 'get2000nlSession') return { success: true, session: { connected: true } };
        return new Promise(resolve => { deliver = resolve; });
    });
    const { dom, panel, byId } = await openPanel(send);
    try {
        panel.setSelection('first', '');
        byId('connect-lookup').click();
        panel.setSelection('second', '');
        deliver({ success: true, result: { items: [{ headword: 'first' }] } });
        await tick();
        expect(byId('connect-result').textContent).toBe('');
        byId('connect-translate').click();
        deliver({ success: true, result: { status: 'pending', retryAfterMs: 300 } });
        await tick();
        expect(byId('connect-result').textContent).toMatch(/preparing/);
        panel.setSelection('third', '');
        await new Promise(resolve => setTimeout(resolve, 330));
        expect(send).toHaveBeenCalledTimes(3);
        expect(byId('connect-result').textContent).toBe('');
    } finally { dom.window.close(); }
});
