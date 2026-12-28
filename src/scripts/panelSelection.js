// Display only selections belonging to this panel's active tab and document.
async function observePanelSelections(browser, display, probe, history) {
    const { id: windowId } = await browser.windows.getCurrent();
    let tabId;
    let generation = 0;
    let navigatedAt = 0;

    async function consume(checkPage = false, restore = false) {
        if (!Number.isInteger(tabId)) return;
        const requestGeneration = generation;
        const response = await browser.runtime.sendMessage({
            version: 1, action: 'consumeSelectionSnapshot', tabId,
        });
        if (requestGeneration !== generation || !response?.success) return;
        const snapshot = response.selection;
        if (snapshot?.tabId === tabId && snapshot.createdAt >= navigatedAt) display(snapshot);
        else if (checkPage && probe) probe(tabId, restore, () => requestGeneration === generation);
    }

    function checkSelection(checkPage, restore) {
        consume(checkPage, restore).catch(() => console.error('Could not load the current selection'));
    }

    function activate(id, restore = false) {
        if (Number.isInteger(tabId)) history?.leave(tabId);
        generation++;
        tabId = id;
        navigatedAt = 0;
        display({});
        checkSelection(true, restore);
    }

    browser.tabs.onActivated.addListener(event => {
        if (event.windowId === windowId) activate(event.tabId, true);
    });
    browser.tabs.onUpdated.addListener((id, change) => {
        if (probe && id === tabId && change.status === 'complete') checkSelection(true, false);
        if (change.status === 'loading' || change.url) history?.forget(id);
        if (id === tabId && (change.status === 'loading' || change.url)) {
            generation++;
            navigatedAt = Date.now();
            display({});
        }
    });
    if (history) browser.tabs.onRemoved.addListener(history.forget);
    browser.storage.onChanged.addListener((changes, area) => {
        if (area === 'session' && changes.sidePanel_textSelected?.newValue) checkSelection();
    });

    const [active] = await browser.tabs.query({ active: true, windowId });
    if (generation === 0 && active) activate(active.id, true);
}
