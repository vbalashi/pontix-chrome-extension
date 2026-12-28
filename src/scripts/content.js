// Ensure script only runs once
if (window.translatorExtensionLoaded) {
    console.log("Pontix content script already loaded, skipping");
} else {
    window.translatorExtensionLoaded = true;

    console.log("🔄 Pontix v4.0 - Native Side Panel Loaded on:", window.location.hostname);

    // Configuration
    let maxWordCount = 25; // Default maximum word count for translation

    // Selection tracking variables
    let lastSelection = null;
    let selectionRoot = null;
    function rememberSelectionRoot(event) {
        const root = event.composedPath()[0]?.getRootNode?.();
        selectionRoot = root instanceof ShadowRoot ? root : null;
    }

    let navigationKey;
    let navigationId;
    function currentNavigationId() {
        const key = window.location.href + '|' + (window.navigation?.currentEntry?.id || '');
        if (key !== navigationKey) {
            navigationKey = key;
            navigationId = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
        }
        return navigationId;
    }
    let selectionTimeout = null;
    let isMouseDown = false; // Track mouse state
    let mouseUpTimeout = null; // Additional timeout for mouse release
    let doubleClickTimeout = null; // Track double-click events
    let lastClickTime = 0; // Track timing between clicks
    let lastMouseUpTime = 0; // Track mouse up timing
    let lastProcessedTime = 0; // Track when we last processed a selection
    const DOUBLE_CLICK_DELAY = 400; // Maximum time between clicks to consider it a double-click
    const SELECTION_DELAY = 500; // Delay after mouse release to allow for selection expansion
    const MIN_PROCESS_INTERVAL = 100; // Minimum time between processing selections

    // Initialize extension
    function initializeExtension() {
        console.log("🚀 Initializing Pontix content script...");

        try {
            if (!globalThis.PontixFrames) loadExtensionSettings();
            setupSelectionHandlers();
            globalThis.PontixFrames?.observe(document, (doc, capture, languageCode) => {
                if (capture.selectedText.length > PontixReadingContext.MAX_SELECTION) {
                    sendToSidePanel('', '', 'Selection too long');
                    return;
                }
                lastSelection = null;
                globalThis.PontixFrames.mark(doc);
                sendToSidePanel(capture.selectedText, capture.sentence, null, {...capture.locator, languageCode});
            });

            // Test if chrome.runtime is available
            if (chrome && chrome.runtime) {
                // Notify background script
                chrome.runtime.sendMessage({
                    version: 1,
                    action: "contentScriptLoaded",
                    hostname: window.location.hostname,
                    url: window.location.href
                }).catch(e => {
                    console.log("Note: Could not notify background script (extension might be reloading):", e.message);
                });
            }

            console.log("✅ Pontix content script initialized successfully");
        } catch (error) {
            console.error("❌ Error initializing Pontix content script:", error);
        }
    }

    // Load extension settings from storage
    function loadExtensionSettings() {
        try {
            if (chrome && chrome.storage && chrome.storage.sync) {
                chrome.storage.sync.get("translatorSettings", (result) => {
                    if (chrome.runtime.lastError) {
                        console.log("Storage error:", chrome.runtime.lastError);
                        return;
                    }

                    if (result.translatorSettings) {
                        if (result.translatorSettings.maxWordCount) {
                            maxWordCount = result.translatorSettings.maxWordCount;
                            console.log("📋 Loaded maxWordCount setting:", maxWordCount);
                        }
                    } else {
                        console.log("📋 Using default settings");
                    }
                });
            }
        } catch (e) {
            console.log("Note: Could not load settings:", e.message);
        }
    }

    // Setup selection handlers
    function setupSelectionHandlers() {
        console.log("🎯 Setting up selection handlers for side panel");

        try {
            // Capture before the page can stop propagation and leave the drag latched.
            const listen = { capture: true, passive: true };
            for (const type of ['mousedown', 'touchend', 'keyup']) {
                document.addEventListener(type, rememberSelectionRoot, listen);
            }
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden) return;
                // A tab switch can swallow mouseup and leave an old range deduplicated.
                isMouseDown = false;
                lastSelection = null;
                lastProcessedTime = 0;
                clearTimeout(selectionTimeout);
                clearTimeout(mouseUpTimeout);
                clearTimeout(doubleClickTimeout);
            });
            document.addEventListener('mousedown', () => {
                isMouseDown = true;
                clearTimeout(selectionTimeout);
            }, listen);

            document.addEventListener('mouseup', () => {
                isMouseDown = false;
                const currentTime = Date.now();

                // Check if this is potentially part of a double-click
                const timeSinceLastClick = currentTime - lastClickTime;
                const isDoubleClick = timeSinceLastClick < DOUBLE_CLICK_DELAY;

                lastClickTime = currentTime;
                lastMouseUpTime = currentTime;

                if (isDoubleClick) {
                    // Clear any existing timeouts
                    if (mouseUpTimeout) clearTimeout(mouseUpTimeout);
                    if (doubleClickTimeout) clearTimeout(doubleClickTimeout);

                    // Set a longer timeout for double-clicks to allow user to expand selection
                    doubleClickTimeout = setTimeout(() => {
                        handleSelectionChange();
                        doubleClickTimeout = null;
                    }, SELECTION_DELAY);
                } else {
                    // Single click - use shorter delay
                    if (mouseUpTimeout) clearTimeout(mouseUpTimeout);
                    mouseUpTimeout = setTimeout(() => {
                        // Check if enough time has passed since last mouse up
                        // This prevents rapid fire selections during text expansion
                        const timeSinceMouseUp = Date.now() - lastMouseUpTime;
                        if (timeSinceMouseUp >= 200) {
                            handleSelectionChange();
                        }
                    }, 200);
                }
            }, listen);

            window.addEventListener('blur', () => { isMouseDown = false; });
            document.addEventListener('touchend', handleSelectionChange, listen);
            document.addEventListener('keyup', handleSelectionChange, listen);
            document.addEventListener('selectionchange', debounce(handleSelectionChange, 400), listen);

            console.log("✅ Selection event listeners added");
        } catch (error) {
            console.error("❌ Error setting up selection handlers:", error);
        }

        // Listen for settings updates
        if (chrome && chrome.runtime && chrome.runtime.onMessage) {
            chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
                try {
                    if (request.action === 'pontixReaderReady' && globalThis.PontixFrames) {
                        if (sender.id !== chrome.runtime.id || sender.tab ||
                            sender.url !== chrome.runtime.getURL('html/sidebar.html')) return false;
                        sendResponse({ ready: true });
                        if (request.restore === true && !isMouseDown) {
                            lastSelection = null;
                            lastProcessedTime = 0;
                            processSelection(true);
                        }
                        return false;
                    }
                    if (request.action === 'readerDocument' && globalThis.PontixFrames) {
                        if (sender.id !== chrome.runtime.id || sender.tab ||
                            (sender.url && sender.url !== chrome.runtime.getURL(chrome.runtime.getManifest().background.service_worker))) return false;
                        globalThis.PontixFrames.mark(null);
                        sendResponse({ navigationId: currentNavigationId() });
                        return false;
                    }
                    if (request.action === 'checkSelectionDocument') {
                        const worker = sender.id === chrome.runtime.id && !sender.tab &&
                            (!sender.url || sender.url === chrome.runtime.getURL(chrome.runtime.getManifest().background.service_worker));
                        sendResponse({ current: worker && request.navigationId === currentNavigationId() && (globalThis.PontixFrames?.current() ?? true) });
                        return false;
                    }
                    if (request.action === "updateSettings") {
                        if (request.settings && request.settings.maxWordCount) {
                            maxWordCount = request.settings.maxWordCount;
                            console.log("📋 Updated maxWordCount setting:", maxWordCount);
                        }
                        sendResponse({ success: true });
                    }
                } catch (error) {
                    console.error("Error handling settings update:", error);
                    sendResponse({ success: false, error: error.message });
                }
                return true;
            });
        }
    }

    // Handle selection changes
    function handleSelectionChange() {
        try {
            // Don't process selections while mouse is still down (user is still selecting)
            if (isMouseDown) {
                return;
            }

            // Clear any existing timeout to prevent multiple rapid calls
            if (selectionTimeout) {
                clearTimeout(selectionTimeout);
            }

            // Use a shorter timeout since we now have better upstream timing control
            selectionTimeout = setTimeout(() => {
                processSelection();
            }, 150); // Reduced from 300ms since we have better control upstream
        } catch (error) {
            console.error("Error in handleSelectionChange:", error);
        }
    }

    // Process the current selection
    function processSelection(restored = false) {
        try {
            if (isMouseDown || (globalThis.PontixFrames && document.hidden)) return;
            // Prevent rapid duplicate processing
            const currentTime = Date.now();
            if (currentTime - lastProcessedTime < MIN_PROCESS_INTERVAL) {
                return;
            }

            let focused = document.activeElement;
            while (focused?.shadowRoot?.activeElement) {
                focused = focused.shadowRoot.activeElement;
            }
            if (globalThis.PontixFrames && (focused?.isContentEditable || focused?.matches('input,textarea,select,iframe'))) return;
            let range = null;
            let selectedText = '';
            if (focused?.matches('input,textarea')) {
                // A form control can coexist with an unrelated document Range.
                // Inspect only its selected substring and never a masked value.
                const sensitive = /(?:^|\s)(?:current-password|new-password|one-time-code|cc-\S+)(?:\s|$)/i;
                if (focused.type === 'password' || sensitive.test(focused.autocomplete)) return;
                const mask = getComputedStyle(focused).webkitTextSecurity;
                if (mask && mask !== 'none') return;
                if (focused.selectionStart !== focused.selectionEnd) {
                    selectedText = focused.value.slice(focused.selectionStart, focused.selectionEnd).trim();
                }
            } else {
                const local = selectionRoot?.isConnected && selectionRoot.getSelection?.();
                const selection = local?.rangeCount ? local : window.getSelection();
                if (!selection) return;
                range = selection.rangeCount ? selection.getRangeAt(0) : null;
                selectedText = selection.toString().trim() || range?.toString().trim() || '';
            }

            if (!selectedText) {
                if (lastSelection) sendToSidePanel("", "");
                lastSelection = null;
                return;
            }

            // Keep the offsets from capture time. A live Range changes as the DOM changes.
            const startNode = range?.startContainer || focused;
            const endNode = range?.endContainer || focused;
            const startOffset = range?.startOffset ?? focused?.selectionStart;
            const endOffset = range?.endOffset ?? focused?.selectionEnd;
            const navigation = currentNavigationId();
            const { MAX_SELECTION } = PontixReadingContext;
            const keyText = selectedText.length <= MAX_SELECTION ? selectedText : null;
            if (lastSelection?.navigation === navigation && lastSelection.text === keyText &&
                lastSelection.startNode === startNode && lastSelection.startOffset === startOffset &&
                lastSelection.endNode === endNode && lastSelection.endOffset === endOffset) {
                return;
            }

            const capture = PontixReadingContext.capture(range, selectedText);
            if (!capture) return;
            lastSelection = { navigation, text: keyText, startNode, startOffset, endNode, endOffset };
            if (capture.selectedText.length > MAX_SELECTION) {
                sendToSidePanel("", "", `Selection too long (maximum ${MAX_SELECTION} characters)`);
                return;
            }
            selectedText = capture.selectedText;
            lastProcessedTime = currentTime;

            // Reader applies the account-specific alignment limit in the trusted panel.
            const wordCount = selectedText.split(/\s+/).length;
            if (!globalThis.PontixFrames && wordCount > maxWordCount) {
                console.log(`⚠️ Selection exceeds word limit: ${wordCount}/${maxWordCount} words`);
                sendToSidePanel("", "", `Selection too long (${wordCount}/${maxWordCount} words)`);
                return;
            }

            const { sentence, locator } = capture;

            // Send to side panel
            const startElement = startNode?.nodeType === Node.ELEMENT_NODE ? startNode : startNode?.parentElement;
            const sourceLanguage = startElement?.closest('[lang]')?.lang ?? document.documentElement.lang;
            globalThis.PontixFrames?.mark(null);
            sendToSidePanel(selectedText, sentence, null, { ...locator, languageCode: sourceLanguage, restored });
        } catch (error) {
            console.error("Error processing selection:", error);
        }
    }

    function sendToSidePanel(selectedText, sentence, error = null, locator = {}) {
        try {
            if (!chrome || !chrome.runtime) {
                console.error("Chrome runtime not available");
                return;
            }

            chrome.runtime.sendMessage({
                version: 1,
                action: 'textSelected',
                ...(locator.restored === true && { restored: true }),
                selectedText: selectedText,
                sentence: sentence,
                error: error,
                hostname: window.location.hostname,
                pageUrl: window.location.href,
                pageTitle: (document.title || '').slice(0, 200),
                languageCode: (locator.languageCode ?? document.documentElement.lang ?? '').slice(0, 32),
                navigationId: currentNavigationId(),
                containerText: locator.containerText || '',
                rangeStart: locator.rangeStart,
                rangeEnd: locator.rangeEnd,
                source: 'translatorContentScript'
            }).catch(e => {
                console.error("Error sending message to background script:", e);
            });
        } catch (e) {
            console.error("Error sending message to side panel:", e);
        }
    }

    // Debounce function
    function debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }

    // Initialize when DOM is ready
    try {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initializeExtension, { once: true });
        } else {
            // DOM already loaded, initialize immediately
            setTimeout(initializeExtension, 0);
        }
    } catch (error) {
        console.error("Error setting up initialization:", error);
        // Fallback - try to initialize anyway
        setTimeout(initializeExtension, 100);
    }
}
