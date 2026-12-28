const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');
const loadContent = require('./fixtures/loadContent.cjs');

const scripts = path.join(__dirname, '../src/scripts');

test.each([
    ['concurrent consumers claim a snapshot once', 'selection-worker.mjs'],
    ['collection commands require a current exact entry and an owned private collection', 'collection-worker.mjs'],
    ['Connect commands share a session for lookup and translation', 'connect-panel-worker.mjs'],
])('production worker: %s', (_, fixture) => {
    // Chrome loads the worker as ESM, while this package runs Jest as CommonJS.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pontix-worker-'));
    try {
        fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
        for (const name of ['background', 'panelCardClient', 'panelCollectionClient', 'platformClient', 'security', 'sourceBinding']) {
            fs.copyFileSync(path.join(scripts, name + '.js'), path.join(dir, name + '.js'));
        }
        execFileSync(process.execPath, [path.join(__dirname, 'fixtures', fixture), dir]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test.each(['password', 'text'])('filters the %s input before reading its selection', async type => {
    const dom = new JSDOM('<input>', { runScripts: 'outside-only', url: 'https://example.test' });
    const { window } = dom;
    try {
        const sendMessage = jest.fn().mockResolvedValue({});
        window.chrome = { runtime: { sendMessage } };
        window.console.log = jest.fn();
        loadContent(window);
        await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
        const field = window.document.querySelector('input');
        field.type = type;
        field.value = 'fixture';
        field.focus();
        field.select();
        const getSelection = jest.spyOn(window, 'getSelection');
        window.document.dispatchEvent(new window.Event('keyup'));
        await new Promise(resolve => window.setTimeout(resolve, 220));
        const selections = sendMessage.mock.calls.filter(([m]) => m.action === 'textSelected');
        if (type === 'password') {
            expect(getSelection).not.toHaveBeenCalled();
            expect(selections).toHaveLength(0);
        } else {
            expect(selections).toHaveLength(1);
            expect(selections[0][0].selectedText).toBe('fixture');
        }
    } finally {
        window.close();
    }
});

test('the original page confirms its opaque selection document only to the worker', async () => {
    const dom = new JSDOM('<p>woord</p>', { runScripts: 'outside-only', url: 'https://example.test/article?private=1' });
    const { window } = dom;
    try {
        let handle;
        const sendMessage = jest.fn().mockResolvedValue({});
        window.chrome = { runtime: {
            id: 'pontix', getURL: name => 'chrome-extension://pontix/' + name,
            getManifest: () => ({ background: { service_worker: 'reader-worker-test.js' } }),
            onMessage: { addListener(listener) { handle = listener; } }, sendMessage,
        } };
        window.console.log = jest.fn();
        loadContent(window);
        await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
        const range = window.document.createRange();
        range.selectNodeContents(window.document.querySelector('p'));
        window.getSelection().addRange(range);
        window.document.dispatchEvent(new window.Event('keyup'));
        await new Promise(resolve => window.setTimeout(resolve, 220));
        const snapshot = sendMessage.mock.calls.map(([message]) => message).find(message => message.action === 'textSelected');
        expect(snapshot.navigationId).toMatch(/^[a-f0-9]{32}$/);
        const confirm = (sender) => new Promise(resolve => handle({ action: 'checkSelectionDocument', navigationId: snapshot.navigationId }, sender, resolve));
        const worker = { id: 'pontix', url: 'chrome-extension://pontix/reader-worker-test.js' };
        expect(await confirm({ ...worker, url: 'chrome-extension://pontix/background.js' })).toEqual({ current: false });
        expect(await confirm(worker)).toEqual({ current: true });
        expect(await confirm({ ...worker, tab: { id: 8 } })).toEqual({ current: false });
        expect(await confirm({ ...worker, url: 'chrome-extension://pontix/html/sidebar.html' })).toEqual({ current: false });
        window.history.pushState({}, '', '?private=2');
        expect(await confirm(worker)).toEqual({ current: false });
    } finally {
        window.close();
    }
});

test('Reader restores only a live selection and unlocks a same-range reselect after a lost mouseup', async () => {
    const dom = new JSDOM('<p>woord</p>', { runScripts: 'outside-only', url: 'https://reader.test/', pretendToBeVisual: true });
    const { window } = dom;
    const doc = window.document;
    try {
        let handle;
        const sendMessage = jest.fn().mockResolvedValue({});
        window.chrome = { runtime: {
            id: 'pontix', getURL: name => 'chrome-extension://pontix/' + name,
            onMessage: { addListener(listener) { handle = listener; } }, sendMessage,
        } };
        window.console.log = jest.fn();
        window.eval(fs.readFileSync(path.join(__dirname, '../src/reader/readerFrames.js'), 'utf8'));
        loadContent(window);
        await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
        const range = doc.createRange();
        range.selectNodeContents(doc.querySelector('p'));
        const select = () => window.getSelection().addRange(range);
        const restore = () => handle({ action: 'pontixReaderReady', restore: true },
            { id: 'pontix', url: 'chrome-extension://pontix/html/sidebar.html' }, () => {});
        const deliveries = () => sendMessage.mock.calls.map(([m]) => m).filter(m => m.action === 'textSelected');
        select();
        restore();
        doc.dispatchEvent(new window.Event('mousedown'));
        Object.defineProperty(doc, 'hidden', { value: true, configurable: true });
        doc.dispatchEvent(new window.Event('visibilitychange'));
        Object.defineProperty(doc, 'hidden', { value: false });
        restore();
        expect(deliveries().map(m => m.restored)).toEqual([true, true]);
        window.getSelection().removeAllRanges();
        restore();
        expect(deliveries()).toHaveLength(2);
        select();
        doc.dispatchEvent(new window.Event('keyup'));
        await new Promise(resolve => window.setTimeout(resolve, 250));
        expect(deliveries()).toHaveLength(3);
        expect(deliveries()[2].restored).toBeUndefined();
    } finally { window.close(); }
});
