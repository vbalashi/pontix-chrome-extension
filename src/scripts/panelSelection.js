// Display only selections belonging to this panel's active tab and document.
async function observePanelSelections(browser, display) {
    const { id: windowId } = await browser.windows.getCurrent();
    let tabId;
    let generation = 0;
    let navigatedAt = 0;

    async function consume() {
        if (!Number.isInteger(tabId)) return;
        const requestGeneration = generation;
        const response = await browser.runtime.sendMessage({
            version: 1, action: 'consumeSelectionSnapshot', tabId,
        });
        if (requestGeneration !== generation || !response?.success) return;
        const snapshot = response.selection;
        if (snapshot?.tabId === tabId && snapshot.createdAt >= navigatedAt) display(snapshot);
    }

    function checkSelection() {
        consume().catch(() => console.error('Could not load the current selection'));
    }

    function activate(id) {
        generation++;
        tabId = id;
        navigatedAt = 0;
        display({});
        checkSelection();
    }

    browser.tabs.onActivated.addListener(event => {
        if (event.windowId === windowId) activate(event.tabId);
    });
    browser.tabs.onUpdated.addListener((id, change) => {
        if (id === tabId && (change.status === 'loading' || change.url)) {
            generation++;
            navigatedAt = Date.now();
            display({});
        }
    });
    browser.storage.onChanged.addListener((changes, area) => {
        if (area === 'session' && changes.sidePanel_textSelected?.newValue) checkSelection();
    });

    const [active] = await browser.tabs.query({ active: true, windowId });
    if (generation === 0 && active) activate(active.id);
}
