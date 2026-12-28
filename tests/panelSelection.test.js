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

test('returning to a tab requests its live range, never a cached selection from another tab', async () => {
    const dom = new JSDOM('', { runScripts: 'outside-only' });
    const listeners = {};
    const subscribe = key => ({ addListener: fn => { listeners[key] = fn; } });
    const display = jest.fn();
    const probe = jest.fn();
    const browser = {
        windows: { getCurrent: async () => ({ id: 1 }) },
        tabs: { query: async () => [{ id: 8 }], onActivated: subscribe('activate'), onUpdated: subscribe('update') },
        storage: { onChanged: subscribe('storage') },
        runtime: { sendMessage: async () => ({ success: true, selection: null }) },
    };
    try {
        dom.window.eval(code);
        await dom.window.observePanelSelections(browser, display, probe);
        await tick();
        listeners.activate({ windowId: 1, tabId: 9 });
        await tick();
        const active = probe.mock.calls[1][2];
        listeners.activate({ windowId: 1, tabId: 8 });
        await tick();
        expect(active()).toBe(false);
        expect(probe.mock.calls.map(([id, restore]) => [id, restore])).toEqual([[8, true], [9, true], [8, true]]);
        expect(display.mock.calls).toEqual([[{}], [{}], [{}]]);
    } finally { dom.window.close(); }
});

test('the panel saves the outgoing view before clearing and forgets inactive navigations and closures', async () => {
    const dom = new JSDOM('', { runScripts: 'outside-only' });
    const listeners = {};
    const subscribe = key => ({ addListener: fn => { listeners[key] = fn; } });
    const events = [];
    const browser = {
        windows: { getCurrent: async () => ({ id: 1 }) },
        tabs: { query: async () => [{ id: 8 }], onActivated: subscribe('activate'),
            onUpdated: subscribe('update'), onRemoved: subscribe('remove') },
        storage: { onChanged: subscribe('storage') },
        runtime: { sendMessage: async () => ({ success: true, selection: null }) },
    };
    try {
        dom.window.eval(code);
        await dom.window.observePanelSelections(browser, () => events.push('clear'), null, {
            leave: id => events.push('leave ' + id), forget: id => events.push('forget ' + id),
        });
        listeners.activate({ windowId: 1, tabId: 9 });
        listeners.update(8, { status: 'loading' });
        listeners.remove(9);
        expect(events).toEqual(['clear', 'leave 8', 'clear', 'forget 8', 'forget 9']);
    } finally { dom.window.close(); }
});
