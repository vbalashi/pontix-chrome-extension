const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const code = fs.readFileSync(path.join(__dirname, '../src/scripts/panelSelection.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('tab switches and navigation clear selection and discard obsolete pending claims', async () => {
    const dom = new JSDOM('', { runScripts: 'outside-only' });
    const listeners = {};
    const subscribe = key => ({ addListener: fn => { listeners[key] = fn; } });
    const deliveries = [];
    const send = jest.fn(({ tabId }) => new Promise(resolve => {
        deliveries.push((word, createdAt = Date.now()) => resolve({ success: true, selection: { tabId, selectedText: word, createdAt } }));
    }));
    const display = jest.fn();
    const browser = {
        windows: { getCurrent: async () => ({ id: 5 }) },
        tabs: { query: async () => [{ id: 11 }], onActivated: subscribe('activate'), onUpdated: subscribe('navigate') },
        storage: { onChanged: subscribe('store') },
        runtime: { sendMessage: send },
    };
    try {
        dom.window.eval(code);
        await dom.window.observePanelSelections(browser, display);
        listeners.activate({ windowId: 7, tabId: 12 });
        expect(send).toHaveBeenCalledTimes(1);
        listeners.activate({ windowId: 5, tabId: 12 });
        deliveries[0]('wrong tab');
        deliveries[1]('current selection');
        await tick();
        expect(display.mock.calls.map(([s]) => s.selectedText).filter(Boolean)).toEqual(['current selection']);
        listeners.store({ sidePanel_textSelected: { newValue: {} } }, 'session');
        listeners.navigate(12, { status: 'loading' });
        deliveries[2]('before navigation');
        listeners.store({ sidePanel_textSelected: { newValue: {} } }, 'session');
        deliveries[3]('stale claim', 1);
        await tick();
        expect(display).toHaveBeenLastCalledWith({});
    } finally { dom.window.close(); }
});
