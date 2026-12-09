const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const src = path.join(__dirname, '../src');
const html = fs.readFileSync(path.join(src, 'html/sidebar.html'), 'utf8');
const code = fs.readFileSync(path.join(src, 'scripts/connectedPanel.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const binding = { sourceKind: 'web_page', selectedText: 'bank', tabId: 7 };

async function openPanel(respond, initialConnected = true) {
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const window = dom.window;
    let connected = initialConnected;
    const send = jest.fn(async message => {
        switch (message.action) {
            case 'connect2000nl': connected = true; break;
            case 'disconnect2000nl': connected = false; break;
            case 'get2000nlSession': break;
            default: return respond(message);
        }
        return { success: true, session: { connected } };
    });
    window.chrome = { runtime: { sendMessage: send } };
    window.eval(code);
    const panel = window.createConnectedPanel();
    await panel.initialize();
    return { dom, panel, send, byId: id => window.document.getElementById(id) };
}

test('one session supports explicit search and literal/context translation in the selected language', async () => {
    const { dom, panel, send, byId } = await openPanel(message => {
        if (message.action === 'platformSearch') return { success: true, result: { items: [{ headword: 'train', text: 'Je prends le train.' }] } };
        return { success: true, result: { status: 'ready', literalTranslatedText: 'the train', translatedText: 'by rail' } };
    }, false);
    try {
        panel.setSelection('le train', 'Je prends le train.', 'fr');
        expect(byId('connect-lookup').disabled).toBe(true);
        byId('connect-sign-in').click();
        await tick();
        expect(send.mock.calls.map(([m]) => m.action)).toEqual(['get2000nlSession', 'connect2000nl']);
        byId('connect-search').click();
        await tick();
        expect(byId('connect-result').textContent).toContain('Je prends le train.');
        byId('connect-translate').click();
        await tick();
        expect(byId('connect-result').textContent).toContain('Literalthe train');
        expect(byId('connect-result').textContent).toContain('In contextby rail');
        expect(send.mock.calls.slice(-2).map(([m]) => m)).toEqual([
            { version: 1, action: 'platformSearch', query: 'le train', languageCode: 'fr' },
            { version: 1, action: 'platformTextTranslation', text: 'le train', sourceLanguageCode: 'fr', contextText: 'Je prends le train.' },
        ]);
        byId('connect-sign-out').click();
        await tick();
        expect(byId('connect-result').textContent).toBe('');
        expect(byId('connect-translate').disabled).toBe(true);
    } finally { dom.window.close(); }
});

test('generates a preview and saves only the explicitly accepted candidate', async () => {
    const draft = { candidateId: 'draft-fixture', revision: 1 };
    const { dom, panel, send, byId } = await openPanel(message => {
        if (message.action === 'platformCardDraft') return { success: true, result: { draft, headword: 'beek', definition: 'kleine rivier', example: 'De beek stroomt.' } };
        if (message.action === 'platformSaveDraft') return { success: true, result: { entryId: 'created' } };
        return { success: true, result: { items: [] } };
    });
    try {
        panel.setSelection('beek', 'Dit is een beek.', 'nl');
        byId('connect-generate').click();
        await tick();
        expect(byId('connect-result').textContent).toContain('kleine rivier');
        expect(send.mock.calls.map(([m]) => m.action)).toEqual(['get2000nlSession', 'platformCardDraft']);
        byId('connect-result').querySelector('[data-connect-action=save]').click();
        await tick();
        expect(send.mock.calls.slice(2).map(([m]) => m.action)).toEqual(['platformSaveDraft', 'platformLookup']);
        expect(send.mock.calls[2][0].draft).toEqual(draft);
        expect(byId('connect-result').textContent).toContain('Card saved');
    } finally { dom.window.close(); }
});

test('matches action buttons to capabilities on each exact entry and reuses the event on retry', async () => {
    const rows = [
        { entryId: 'similar', ownerId: 'opaque-account', headword: 'bankje', matchRelation: 'unknown', actions: ['train'] },
        { entryId: 'one', ownerId: 'opaque-account', headword: 'bank', matchRelation: 'exact', actions: ['train'] },
        { entryId: 'two', ownerId: 'opaque-account', headword: 'bank', matchRelation: 'exact', actions: ['remember', 'forgot'] },
    ];
    let attempts = 0;
    const { dom, panel, send, byId } = await openPanel(message => {
        if (message.action === 'platformLookup') return { success: true, result: { items: rows } };
        return ++attempts === 1 ? { success: false } : { success: true, result: { entryId: 'two' } };
    });
    try {
        panel.setSelection('bank', 'Een bank.', 'nl', binding);
        byId('connect-lookup').click();
        await tick();
        const sections = byId('connect-result').querySelectorAll('.connect-entry');
        expect(byId('connect-result').textContent).not.toContain('opaque-account');
        expect(sections[0].querySelector('button')).toBeNull();
        expect(sections[1].querySelector('button').dataset.connectAction).toEqual('learn');
        const forgot = sections[2].querySelector('[data-connect-action=forgot]');
        forgot.click();
        forgot.click();
        await tick();
        expect(attempts).toEqual(1);
        forgot.click();
        await tick();
        const writes = send.mock.calls.map(([m]) => m).filter(m => m.action === 'platformCardAction');
        expect(writes).toHaveLength(2);
        expect(writes[1]).toEqual(writes[0]);
        expect(writes[1]).toMatchObject({ entryId: 'two', ownerId: 'opaque-account', operation: 'forgot', sourceBinding: binding, clientEventId: expect.any(String) });
        expect(send.mock.calls.at(-1)[0].action).toBe('platformLookup');
        expect(byId('connect-result').textContent).toContain('Forgot recorded.');
    } finally { dom.window.close(); }
});

test('unknown language gates dictionary actions and selection changes cancel pending retries', async () => {
    let deliver;
    const { dom, panel, send, byId } = await openPanel(() => new Promise(resolve => { deliver = resolve; }));
    try {
        panel.setSelection('first', '', '');
        expect(byId('connect-language-hint').hidden).toBe(false);
        for (const id of ['connect-lookup', 'connect-search', 'connect-generate']) expect(byId(id).disabled).toBe(true);
        byId('connect-translate').click();
        expect(send.mock.calls.at(-1)[0]).toEqual({ version: 1, action: 'platformTextTranslation', text: 'first' });
        panel.setSelection('second', '', 'nl');
        deliver({ success: true, result: { status: 'ready', translatedText: 'obsolete' } });
        await tick();
        expect(byId('connect-result').textContent).toBe('');
        byId('connect-translate').click();
        deliver({ success: true, result: { status: 'pending', retryAfterMs: 300 } });
        await tick();
        expect(byId('connect-result').textContent).toMatch(/preparing/);
        panel.setSelection('third', '', 'nl');
        await new Promise(resolve => setTimeout(resolve, 330));
        expect(send).toHaveBeenCalledTimes(3);
        expect(byId('connect-result').textContent).toBe('');
    } finally { dom.window.close(); }
});
