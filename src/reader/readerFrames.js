// Run only in the top frame. Read a reader's same-origin DOM directly, never postMessage.
globalThis.PontixFrames = (() => {
    const seen = new WeakSet();
    let selectedDocument = null;
    let selectedUrl = '';
    function mark(doc) {
        selectedDocument = doc;
        selectedUrl = doc?.location.href || '';
    }
    function current() {
        if (!selectedDocument) return true;
        try {
            let win = selectedDocument.defaultView;
            if (!win || win.document !== selectedDocument || win.location.href !== selectedUrl) return false;
            while (win !== window) {
                if (!win.frameElement?.isConnected) return false;
                win = win.parent;
            }
            return true;
        } catch {
            return false;
        }
    }
    function observe(doc, notify, depth = 0) {
        if (!doc || seen.has(doc) || depth > 5) return;
        seen.add(doc);
        function watch(frame) {
            if (frame.tagName !== 'IFRAME') return;
            try {
                observe(frame.contentDocument, notify, depth + 1);
            } catch {
                /* inaccessible reader */
            }
        }
        doc.addEventListener('load', (event) => watch(event.target), true);
        doc.querySelectorAll('iframe').forEach(watch);
        if (!depth) return;
        let timer, previous;
        const update = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                try {
                    const selection = doc.getSelection();
                    if (
                        !selection?.rangeCount ||
                        selection.isCollapsed ||
                        doc.defaultView?.document !== doc
                    ) {
                        previous = null;
                        return;
                    }
                    const range = selection.getRangeAt(0);
                    if (
                        range.startContainer.parentElement?.isContentEditable ||
                        range.endContainer.parentElement?.isContentEditable ||
                        doc.activeElement?.matches('input,textarea,select')
                    )
                        return;
                    const text = selection.toString().trim();
                    if (!text) return;
                    const { startContainer, startOffset, endContainer, endOffset } = range;
                    if (
                        selectedDocument === doc &&
                        previous?.text === text &&
                        previous.startContainer === startContainer &&
                        previous.endContainer === endContainer &&
                        previous.startOffset === startOffset &&
                        previous.endOffset === endOffset
                    )
                        return;
                    const result = PontixReadingContext.capture(range, text);
                    if (!result) return;
                    previous =
                        text.length <= 2000
                            ? { text, startContainer, startOffset, endContainer, endOffset }
                            : null;
                    const lang =
                        range.startContainer.parentElement?.closest('[lang]')?.lang ||
                        doc.documentElement.lang ||
                        document.documentElement.lang;
                    notify(doc, result, lang);
                } catch {
                    /* reader navigated */
                }
            }, 220);
        };
        doc.addEventListener('selectionchange', update, true);
        doc.addEventListener('mouseup', update, true);
        doc.addEventListener('keyup', update, true);
    }
    return { mark, current, observe };
})();
