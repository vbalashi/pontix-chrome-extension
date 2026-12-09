const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');

const scripts = path.join(__dirname, '../src/scripts');

test.each([
    ['concurrent consumers claim a snapshot once', 'selection-worker.mjs'],
    ['Connect commands share a session for lookup and translation', 'connect-panel-worker.mjs'],
])('production worker: %s', (_, fixture) => {
    // Chrome loads the worker as ESM, while this package runs Jest as CommonJS.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pontix-worker-'));
    try {
        fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
        for (const name of ['background', 'platformClient', 'security', 'sourceBinding']) {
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
        window.eval(fs.readFileSync(path.join(scripts, 'content.js'), 'utf8'));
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
