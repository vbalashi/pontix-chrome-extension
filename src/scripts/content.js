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
            loadExtensionSettings();
            setupSelectionHandlers();

            // Test if chrome.runtime is available
            if (chrome && chrome.runtime) {
                // Notify background script
                chrome.runtime.sendMessage({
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
            // Track mouse state to ensure we wait for button release
            document.addEventListener('mousedown', () => {
                isMouseDown = true;
                console.log("🖱️ Mouse down detected");
            }, { passive: true });

            document.addEventListener('mouseup', (event) => {
                isMouseDown = false;
                const currentTime = Date.now();

                console.log("🖱️ Mouse up detected");

                // Check if this is potentially part of a double-click
                const timeSinceLastClick = currentTime - lastClickTime;
                const isDoubleClick = timeSinceLastClick < DOUBLE_CLICK_DELAY;

                lastClickTime = currentTime;
                lastMouseUpTime = currentTime;

                if (isDoubleClick) {
                    console.log("🖱️ Double-click detected, extending delay to allow for selection expansion");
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
            }, { passive: true });

            // Remove the duplicate mouseup listener to avoid double processing
            // document.addEventListener('mouseup', handleSelectionChange, { passive: true });

            // Keep other event types for compatibility
            document.addEventListener('touchend', handleSelectionChange, { passive: true });
            document.addEventListener('keyup', handleSelectionChange, { passive: true });

            // Use passive listener for selectionchange with longer debounce to work well with our new logic
            document.addEventListener('selectionchange', debounce(handleSelectionChange, 400), { passive: true });

            // Add specific handling for sites that use shadow DOM or custom selection
            // Check for Shadow DOM elements
            if (document.querySelector('[data-reactroot]') ||
                document.querySelector('[data-testid]') ||
                window.location.hostname.includes('amazon.com')) {
                console.log("🔍 Detected special site, adding enhanced selection detection");

                // Add capture phase listeners for better compatibility with React/Amazon sites
                // But avoid duplicate mouseup handling by using a flag
                document.addEventListener('mouseup', (event) => {
                    // Only handle if the main mouseup handler hasn't processed this in the last 50ms
                    if (Date.now() - lastMouseUpTime > 50) {
                        handleSelectionChange();
                    }
                }, { capture: true, passive: true });

                document.addEventListener('selectionchange', debounce(handleSelectionChange, 300), { capture: true, passive: true });

                // Also listen on document body for sites that intercept events
                if (document.body) {
                    document.body.addEventListener('touchend', handleSelectionChange, { passive: true });
                }
            }

            console.log("✅ Selection event listeners added");
        } catch (error) {
            console.error("❌ Error setting up selection handlers:", error);
        }

        // Listen for settings updates
        if (chrome && chrome.runtime && chrome.runtime.onMessage) {
            chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
                try {
                    if (request.action === 'checkSelectionDocument') {
                        const worker = sender.id === chrome.runtime.id && !sender.tab &&
                            (!sender.url || sender.url === chrome.runtime.getURL('background.js'));
                        sendResponse({ current: worker && request.navigationId === currentNavigationId() });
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
                console.log("⏸️ Mouse still down, waiting for release...");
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
    function processSelection() {
        try {
            // Prevent rapid duplicate processing
            const currentTime = Date.now();
            if (currentTime - lastProcessedTime < MIN_PROCESS_INTERVAL) {
                console.log("⏸️ Skipping duplicate selection processing (too soon after last processing)");
                return;
            }

            let focused = document.activeElement;
            while (focused?.shadowRoot?.activeElement) {
                focused = focused.shadowRoot.activeElement;
            }
            if (focused?.matches('input[type="password" i]')) return;

            const selection = window.getSelection();
            if (!selection) {
                console.log("No selection object available");
                return;
            }

            let selectedText = selection.toString().trim();

            // Fallback for sites that don't properly expose selection
            if (!selectedText && selection.rangeCount > 0) {
                try {
                    const range = selection.getRangeAt(0);
                    selectedText = range.toString().trim();
                } catch (e) {
                    console.log("Range selection extraction failed:", e);
                }
            }

            // Additional fallback for Amazon and similar sites
            if (!selectedText) {
                // Try to get selected text from any focused element
                const activeElement = document.activeElement;
                if (activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA')) {
                    const start = activeElement.selectionStart;
                    const end = activeElement.selectionEnd;
                    if (start !== end) {
                        selectedText = activeElement.value.substring(start, end).trim();
                    }
                }
            }

            if (!selectedText) {
                if (lastSelection) sendToSidePanel("", "");
                lastSelection = null;
                return;
            }

            const range = selection.rangeCount ? selection.getRangeAt(0) : null;
            // Keep the offsets from capture time. A live Range changes as the DOM changes.
            const startNode = range?.startContainer || focused;
            const endNode = range?.endContainer || focused;
            const startOffset = range?.startOffset ?? focused?.selectionStart;
            const endOffset = range?.endOffset ?? focused?.selectionEnd;
            if (lastSelection?.text === selectedText &&
                lastSelection.startNode === startNode && lastSelection.startOffset === startOffset &&
                lastSelection.endNode === endNode && lastSelection.endOffset === endOffset) {
                return;
            }

            lastSelection = { text: selectedText, startNode, startOffset, endNode, endOffset };
            const capture = captureDomSelection(range, selectedText);
            selectedText = capture.selectedText;
            lastProcessedTime = currentTime;

            // Check word count limit
            const wordCount = selectedText.split(/\s+/).length;
            if (wordCount > maxWordCount) {
                console.log(`⚠️ Selection exceeds word limit: ${wordCount}/${maxWordCount} words`);
                sendToSidePanel("", "", `Selection too long (${wordCount}/${maxWordCount} words)`);
                return;
            }

            const { sentence, locator } = capture;

            console.log("📝 Text selected:", {
                selectedTextLength: selectedText.length,
                wordCount: wordCount,
                sentenceLength: sentence ? sentence.length : 0,
                hostname: window.location.hostname
            });

            // Send to side panel
            const startElement = startNode?.nodeType === Node.ELEMENT_NODE ? startNode : startNode?.parentElement;
            const sourceLanguage = startElement?.closest('[lang]')?.lang ?? document.documentElement.lang;
            sendToSidePanel(selectedText, sentence, null, { ...locator, languageCode: sourceLanguage });
        } catch (error) {
            console.error("Error processing selection:", error);
        }
    }

    function captureDomSelection(range, selectedText) {
        const fallback = { selectedText, sentence: selectedText, locator: {} };
        if (!range || range.collapsed) return fallback;

        const container = range.commonAncestorContainer;
        const element = container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement;
        if (!element) return fallback;

        const fullText = element.textContent;
        const rangeText = range.toString();
        if (rangeText.trim() !== selectedText) return fallback;

        const prefix = range.cloneRange();
        prefix.selectNodeContents(element);
        prefix.setEnd(range.startContainer, range.startOffset);
        const start = prefix.toString().length + rangeText.length - rangeText.trimStart().length;
        const end = start + selectedText.length;
        if (fullText.slice(start, end) !== selectedText) return fallback;

        const wordCharacter = /[\w\u00C0-\u024F\u1E00-\u1EFF\u0400-\u04FF]/;
        let wordStart = start;
        let wordEnd = end;
        while (wordStart > 0 && wordCharacter.test(fullText[wordStart - 1])) wordStart--;
        while (wordEnd < fullText.length && wordCharacter.test(fullText[wordEnd])) wordEnd++;
        if (wordEnd - wordStart > selectedText.length + 50) {
            wordStart = start;
            wordEnd = end;
        }

        const text = fullText.slice(wordStart, wordEnd);
        const rangeStart = fullText.slice(0, wordStart).replace(/\s+/g, ' ').trimStart().length;
        // An inline element may contain just one word of the surrounding sentence.
        const paragraph = element.closest('p,li,blockquote,td,th,pre,h1,h2,h3,h4,h5,h6,div') || element;
        const beforeElement = range.cloneRange();
        beforeElement.selectNodeContents(paragraph);
        beforeElement.setEnd(element, 0);
        const sentenceStartOffset = beforeElement.toString().length + wordStart;
        return {
            selectedText: text,
            sentence: extractSentenceFromText(paragraph.textContent, text, sentenceStartOffset),
            locator: {
                containerText: fullText.replace(/\s+/g, ' ').trim(),
                rangeStart,
                rangeEnd: rangeStart + text.replace(/\s+/g, ' ').length,
            },
        };
    }

    function sendToSidePanel(selectedText, sentence, error = null, locator = {}) {
        try {
            if (!chrome || !chrome.runtime) {
                console.error("Chrome runtime not available");
                return;
            }

            console.log('🚀 Content script sending to background:', {
                selectedTextLength: selectedText ? selectedText.length : 0,
                sentenceLength: sentence ? sentence.length : 0,
                error: error,
                hostname: window.location.hostname
            });

            chrome.runtime.sendMessage({
                action: 'textSelected',
                selectedText: selectedText,
                sentence: sentence,
                error: error,
                hostname: window.location.hostname,
                pageUrl: window.location.href,
                pageTitle: document.title || '',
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

    // Extract sentence from full text
    function extractSentenceFromText(fullText, selectedText, selectionIndex) {
        try {
            // Define sentence-ending punctuation
            const sentenceEnders = /[.!?]/;

            // Find sentence boundaries
            let start = 0;
            let end = fullText.length;

            // Look backwards for sentence start
            for (let i = selectionIndex - 1; i >= 0; i--) {
                if (sentenceEnders.test(fullText[i])) {
                    start = i + 1;
                    break;
                }
            }

            // Look forwards for sentence end
            for (let i = selectionIndex + selectedText.length - 1; i < fullText.length; i++) {
                if (sentenceEnders.test(fullText[i])) {
                    end = i + 1;
                    break;
                }
            }

            const sentence = fullText.slice(start, end).replace(/\s+/g, ' ').trim();
            const limit = 500;
            if (sentence.length <= limit) return sentence || selectedText;

            const prefixLength = fullText.slice(start, selectionIndex).replace(/\s+/g, ' ').trimStart().length;
            const selectedLength = selectedText.replace(/\s+/g, ' ').length;
            const surrounding = Math.max(0, Math.floor((limit - selectedLength) / 2));
            const offset = Math.max(0, Math.min(prefixLength - surrounding, sentence.length - limit));
            return sentence.slice(offset, offset + limit).trim();
        } catch (error) {
            console.error("Error extracting sentence from text:", error);
            return selectedText;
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
