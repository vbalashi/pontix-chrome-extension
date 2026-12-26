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
    window.eval(fs.readFileSync(path.join(src, 'scripts/collectionChooser.js'), 'utf8'));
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

test('lookup and contextual translation coexist in either order and refresh only the saved card', async () => {
    const entry = {
        entryId: 'desk', ownerId: 'owner', matchRelation: 'exact',
        headword: 'bureau', definition: 'Een tafel om aan te werken.', actions: ['train'],
    };
    let translated = 0;
    let learned = false;
    const { dom, panel, send, byId } = await openPanel(message => {
        if (message.action === 'platformTextTranslation') {
            return { success: true, result: { status: 'ready', translatedText: 'desk ' + ++translated } };
        }
        if (message.action === 'platformLookup') {
            return { success: true, result: { items: [{ ...entry, actions: learned ? ['remember'] : ['train'] }] } };
        }
        if (message.action === 'platformCardAction') {
            learned = true;
            return { success: true, result: { entryId: entry.entryId } };
        }
        return { success: false };
    });
    try {
        panel.setSelection('bureau', 'Ik zit aan mijn bureau.', 'nl', { ...binding, selectedText: 'bureau' });
        const result = byId('connect-result');
        const click = async id => { byId(id).click(); await tick(); };
        expect(send).toHaveBeenCalledTimes(1);
        await click('connect-translate');
        await click('connect-lookup');
        expect(result.textContent).toContain('desk 1');
        expect(result.textContent).toContain(entry.definition);
        const train = result.querySelector('[data-connect-action=learn]');
        await click('connect-translate');
        expect(result.textContent).not.toContain('desk 1');
        expect(result.textContent).toContain('desk 2');
        expect(result.textContent).toContain(entry.definition);
        await click('connect-search');
        expect(result.textContent).toContain('Try again.');
        expect(result.textContent).toContain('desk 2');
        expect(result.textContent).toContain(entry.definition);

        train.click();
        await tick();
        expect(result.textContent).toContain('Added to training.');
        expect(result.textContent).toContain('desk 2');
        expect(result.querySelector('[data-connect-action=remember]')).not.toBeNull();
        train.click();
        expect(send.mock.calls.filter(([m]) => m.action === 'platformCardAction')).toHaveLength(1);
        panel.setSelection('bureau', 'Ik zit aan mijn bureau.', 'fr', binding);
        expect(result.textContent).toBe('');
    } finally { dom.window.close(); }
});

test('a late answer for another page cannot overwrite current results, and logout clears every answer', async () => {
    let finish;
    const { dom, panel, byId } = await openPanel(message => {
        if (message.action === 'platformLookup') return new Promise(resolve => { finish = resolve; });
        if (message.action === 'platformTextTranslation') return { success: true, result: { translatedText: 'desk' } };
        return { success: false, status: 401 };
    });
    try {
        const result = byId('connect-result');
        panel.setSelection('bank', 'Een bank.', 'nl', binding);
        byId('connect-lookup').click();
        panel.setSelection('bureau', 'Een bureau.', 'nl');
        byId('connect-translate').click();
        await tick();
        finish({ success: true, result: { items: [{ headword: 'bank' }] } });
        await tick();
        expect(result.textContent).toContain('desk');
        expect(result.textContent).not.toContain('bank');
        byId('connect-search').click();
        await tick();
        expect(result.textContent).toBe('');
        expect(byId('connect-sign-in').hidden).toBe(false);
    } finally { dom.window.close(); }
});

test('shares the heading for exact senses while keeping actions separate and discarding a changed account', async () => {
    const common = { ownerId: 'old', headword: 'bank', partOfSpeech: 'noun', matchRelation: 'exact' };
    const items = [
        { ...common, entryId: 'seat', actions: ['train'], definition: 'seat' },
        { ...common, entryId: 'money', actions: ['save'], definition: 'financial institution' },
    ];
    const { dom, panel, send, byId } = await openPanel(message => {
        if (message.action === 'platformLookup') return { success: true, result: { items } };
        if (message.action === 'platformTextTranslation') return { success: true, result: { translatedText: 'sofa' } };
        return { success: false, error: '2000nl_session_changed' };
    });
    try {
        panel.setSelection('bank', 'Een bank.', 'nl', binding);
        byId('connect-lookup').click();
        await tick();
        byId('connect-translate').click();
        await tick();
        const result = byId('connect-result');
        expect(result.querySelectorAll('.connect-entry-header')).toHaveLength(1);
        const entries = result.querySelectorAll('.connect-entry');
        expect(entries[0].querySelector('button').dataset.connectAction).toBe('learn');
        expect(entries[1].querySelector('button').dataset.connectAction).toBe('save');
        entries[1].querySelector('button').click();
        await tick();
        expect(send.mock.calls.at(-1)[0]).toMatchObject({ entryId: 'money', operation: 'save' });
        expect(result.textContent).toContain('account has changed');
        expect(result.textContent).not.toContain('sofa');
        expect(result.querySelector('button')).toBeNull();
    } finally { dom.window.close(); }
});

test('the panel loads its collection chooser before the controller and never applies old memberships to a new selection', async () => {
    const row = { entryId: 'one', ownerId: 'owner', languageCode: 'nl', headword: 'bank',
        actions: ['train'], canCollect: true, matchRelation: 'exact' };
    let respond;
    const { dom, panel, send, byId } = await openPanel(message => {
        if (message.action === 'platformLookup') return { success: true, result: { items: [row] } };
        return new Promise(resolve => { respond = resolve; });
    });
    try {
        const scripts = [...dom.window.document.scripts].map(script => script.getAttribute('src'));
        expect(scripts).toContain('../collectionChooser.js');
        expect(scripts.indexOf('../collectionChooser.js')).toBeLessThan(scripts.indexOf('../connectedPanel.js'));
        panel.setSelection('bank', 'Een bank.', 'nl', binding);
        byId('connect-lookup').click();
        await tick();
        const results = byId('connect-result');
        const toggle = results.querySelector('.collection-chooser > button');
        expect(send).toHaveBeenCalledTimes(2);
        toggle.click();
        expect(results.querySelector('[data-connect-action=learn]').disabled).toBe(true);
        expect(send.mock.calls.at(-1)[0]).toEqual({
            action: 'platformCollections', version: 1, ownerId: 'owner', languageCode: 'nl',
        });
        panel.setSelection('boek', 'Een boek.', 'nl', { ...binding, selectedText: 'boek' });
        respond({ success: true, result: { collections: [{ id: 'list', name: 'Old', itemCount: 1 }] } });
        await tick();
        expect(results.textContent).toBe('');
        toggle.click();
        expect(send).toHaveBeenCalledTimes(3);
        expect(byId('connect-lookup').disabled).toBe(false);
    } finally { dom.window.close(); }
});

test('a collection session change discards the previous account and all retained answers', async () => {
    const { dom, panel, byId } = await openPanel(message => {
        if (message.action === 'platformLookup') return { success: true, result: { items: [{
            entryId: 'one', ownerId: 'owner', languageCode: 'nl', headword: 'bank', actions: [],
            canCollect: true, matchRelation: 'exact',
        }] } };
        return { success: false, error: '2000nl_session_changed' };
    });
    try {
        panel.setSelection('bank', 'Een bank.', 'nl', binding);
        byId('connect-lookup').click();
        await tick();
        const results = byId('connect-result');
        results.querySelector('.collection-chooser > button').click();
        await tick();
        expect(results.textContent).toContain('account has changed');
        expect(results.querySelector('.collection-chooser')).toBeNull();
        expect(byId('connect-lookup').disabled).toBe(false);
    } finally { dom.window.close(); }
});
