const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

test('only the current personal request can display a result or error, both rendered literally', async () => {
    const dom = new JSDOM(
        '<select id="source-language"><option value="nl">Dutch</option><option value="auto">Auto</option></select><input type="checkbox" id="personal-enabled" checked><div class="translation-box"><div class="translation-content"></div></div>',
        { runScripts: 'outside-only' },
    );
    try {
        const { document } = dom.window;
        const requests = [];
        dom.window.chrome = { runtime: { sendMessage: jest.fn(() => new Promise(resolve => requests.push(resolve))) } };
        dom.window.createConnectedPanel = () => ({});
        jest.spyOn(document, 'addEventListener').mockImplementation(() => {});
        const context = dom.getInternalVMContext();
        const run = script => vm.runInContext(script, context);
        run(fs.readFileSync(path.join(__dirname, '../src/scripts/sidebar.js'), 'utf8'));
        run("currentWord = 'word'; currentSentence = 'context'; settings.enabledProviders.deepl = true; settings.apiKeys.deepl = 'fixture';");
        const translate = () => run("translateText(document.querySelector('.translation-box'), 'deepl', 'en')");
        const output = document.querySelector('.translation-content');
        const literal = '<b>provider response</b>';

        const old = translate();
        expect(dom.window.chrome.runtime.sendMessage.mock.calls[0][0]).toMatchObject({ provider: 'deepl', sourceLang: 'nl' });
        const current = translate();
        requests[1]({ success: true, translation: literal });
        await current;
        requests[0]({ success: false, error: 'superseded error' });
        await old;
        expect(output.textContent).toBe(literal);
        expect(output.firstChild.className).toBe('translation-text');
        expect(output.querySelector('b')).toBeNull();

        const error = translate();
        requests[2]({ success: false, error: literal });
        await error;
        expect(output.textContent).toBe(literal);
        expect(output.firstChild.className).toBe('translation-error');
        expect(output.querySelector('b')).toBeNull();

        const cleared = translate();
        run('invalidatePersonalTranslations()');
        requests[3]({ success: true, translation: 'old selection' });
        await cleared;
        expect(output.textContent).toBe('Ready to translate...');

        const disabled = translate();
        document.getElementById('personal-enabled').checked = false;
        requests[4]({ success: true, translation: 'opted out' });
        await disabled;
        expect(output.textContent).not.toContain('opted out');
        await translate();
        expect(requests).toHaveLength(5);

        document.getElementById('personal-enabled').checked = true;
        dom.window.fetch = jest.fn(async () => ({ ok: true, json: async () => [[['result']]] }));
        const google = () => run("translateText(document.querySelector('.translation-box'), 'google', 'en')");
        await google();
        document.getElementById('source-language').value = 'auto';
        await google();
        const directions = dom.window.fetch.mock.calls.map(([url]) => new URL(url).searchParams.get('sl'));
        expect(directions).toEqual(['nl', 'auto']);
    } finally { dom.window.close(); }
});
