// Isolated content world only. Calibre renders its book in an opaque sandboxed
// srcdoc. Never expose the excerpt to the parent page or listen to page messages.
(() => {
    const worker = (sender) =>
        sender.id === chrome.runtime.id &&
        !sender.tab &&
        (!sender.url || sender.url === chrome.runtime.getURL(chrome.runtime.getManifest().background.service_worker));
    if (window === top) {
        chrome.runtime.onMessage.addListener((request, sender, reply) => {
            if (request.action !== 'calibreOwner' || !worker(sender)) return;
            const selector = 'iframe[id^="read-book-iframe-"][srcdoc][sandbox]';
            // Calibre focuses the selection toolbar before the worker can
            // acknowledge the excerpt. Accept only its adjacent book frame.
            const active = document.activeElement;
            const frames =
                active?.matches('#book-selection-bar-overlay') && active.clientWidth && active.clientHeight
                    ? active.parentElement.querySelectorAll(':scope > div > ' + selector)
                    : [];
            const frame = frames.length === 1 ? frames[0] : active;
            const owner =
                new URLSearchParams(location.hash.slice(1)).get('mode') === 'read_book' &&
                frame?.matches(selector) &&
                !frame.sandbox.contains('allow-same-origin') &&
                frame.clientWidth &&
                frame.clientHeight;
            reply(owner ? { origin: location.origin } : null);
        });
        return;
    }
    if (parent !== top || location.href !== 'about:srcdoc' || self.origin !== 'null') return;
    const book = () => document.body?.matches('.calibre-viewer-paginated, .calibre-viewer-scrolling');
    let timer,
        dragging = false,
        lastGesture = -Infinity,
        previous,
        currentId,
        anchor;
    chrome.runtime.onMessage.addListener((request, sender, reply) => {
        if (request.action !== 'checkSelectionDocument' || !worker(sender)) return;
        reply({
            current: Boolean(
                book() && anchor?.isConnected && currentId && currentId === request.navigationId,
            ),
        });
    });
    function capture() {
        if (dragging || !book() || performance.now() - lastGesture > 1000) return;
        const selection = document.getSelection();
        if (!selection?.rangeCount || selection.isCollapsed) {
            previous = null;
            return;
        }
        const range = selection.getRangeAt(0);
        const { startContainer: start, endContainer: end, startOffset, endOffset } = range;
        if (
            document.activeElement?.matches('input,textarea,select') ||
            [start, end].some(
                (node) =>
                    node.parentElement?.isContentEditable ||
                    node.parentElement?.closest('input,textarea,select,[contenteditable]'),
            )
        )
            return;
        if (
            previous?.start === start &&
            previous.end === end &&
            previous.startOffset === startOffset &&
            previous.endOffset === endOffset
        )
            return;
        const text = selection.toString().trim();
        if (!text) return;
        const result = PontixReadingContext.capture(range, text);
        if (!result) return;
        previous = { start, end, startOffset, endOffset };
        anchor = start;
        currentId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
            n.toString(16).padStart(8, '0'),
        ).join('');
        const tooLong = result.selectedText.length > 2000 || result.selectedText.split(/\s+/).length > 25;
        const { selectedText, sentence, locator } = result;
        const offset =
            locator.containerText === sentence ? locator.rangeStart : sentence.indexOf(selectedText);
        try {
            const port = chrome.runtime.connect({ name: 'pontix-calibre-selection' });
            port.onDisconnect.addListener(() => {
                void chrome.runtime.lastError;
            });
            port.postMessage({
                version: 1,
                navigationId: currentId,
                tooLong,
                selectedText: tooLong ? '' : selectedText,
                sentence: tooLong ? '' : sentence,
                start: tooLong ? 0 : offset,
                languageCode: (
                    start.parentElement?.closest('[lang]')?.lang ||
                    document.documentElement.lang ||
                    ''
                ).slice(0, 32),
            });
        } catch {
            /* extension reloaded */
        }
    }
    function schedule(event) {
        if (!event.isTrusted || !book()) return;
        // A book search can also change the selection without a reader gesture.
        if (event.type === 'selectionchange') {
            if (performance.now() - lastGesture > 800) return;
        } else lastGesture = performance.now();
        clearTimeout(timer);
        if (event.type === 'pointerdown') {
            if (event.button !== 0) return;
            dragging = true;
            previous = null;
            return;
        }
        if (event.type !== 'selectionchange') dragging = false;
        // The toolbar may already own focus at pointerup. Wait for the
        // final range, including the last selectionchange of a drag.
        if (!dragging) timer = setTimeout(capture, 90);
    }
    for (const name of ['pointerdown', 'pointerup', 'pointercancel', 'keyup', 'selectionchange'])
        document.addEventListener(name, schedule, { capture: true, passive: true });
})();
