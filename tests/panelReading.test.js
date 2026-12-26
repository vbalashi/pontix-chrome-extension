const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const src = path.join(__dirname, '../src');
const html = fs.readFileSync(path.join(src, 'html/sidebar.html'), 'utf8');
const code = fs.readFileSync(path.join(src, 'scripts/sidebar.js'), 'utf8');

function readingPanel() {
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const window = dom.window;
    const { document } = window;
    const setSelection = jest.fn();
    window.createConnectedPanel = () => ({ setSelection });
    // Isolate the presentation layer from extension startup, sync and provider requests.
    const handler = jest.spyOn(document, 'addEventListener').mockImplementation(() => {});
    window.eval(code);
    handler.mockRestore();
    window.setupEventListeners();
    return { window, document, setSelection };
}

test('marks the captured occurrence, safely renders inline text and never guesses a repeated offset', () => {
    const { window, document } = readingPanel();
    try {
        const sentence = 'Bij de bank staat een <b>bank</b>.';
        const start = sentence.lastIndexOf('bank');
        const field = document.getElementById('sentence');
        const display = sourceBinding => window.displaySelection({ selectedText: 'bank', sentence, sourceBinding });
        display({ charStart: start, charEnd: start + 4 });
        expect(field.textContent).toBe(sentence);
        expect(field.querySelector('b')).toBeNull();
        expect(field.querySelector('mark').previousSibling.textContent).toBe(sentence.slice(0, start));
        display({ charStart: 2, charEnd: 6 });
        expect(field.querySelector('mark')).toBeNull();
        display(null);
        expect(field.querySelector('mark')).toBeNull();
    } finally { window.close(); }
});

test('expands a centred preview in place, without changing the original context or making another request', () => {
    const { window, document, setSelection } = readingPanel();
    try {
        const sentence = 'links '.repeat(40) + 'bank ' + 'rechts '.repeat(40);
        window.displaySelection({ selectedText: 'bank', sentence });
        const field = document.getElementById('sentence');
        const toggle = document.getElementById('toggle-context');
        expect(field.querySelector('mark').textContent).toBe('bank');
        expect(field.textContent.length).toBeLessThan(150);
        expect(toggle.hidden).toBe(false);
        expect(setSelection).toHaveBeenCalledWith('bank', sentence, 'nl', null);
        toggle.click();
        expect(field.textContent).toBe(sentence);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(setSelection).toHaveBeenCalledTimes(1);
        window.displaySelection({});
        expect(field.textContent).toBe('');
        expect(toggle.hidden).toBe(true);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
    } finally { window.close(); }
});
