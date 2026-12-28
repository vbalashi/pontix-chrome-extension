import { msg } from './readingLocale.js';
import { button, el } from './readerSettings.js';

// Ping only the active page. A failed ping can also mean restricted site
// access, so never reload automatically or ask for broader permissions.
export async function checkReaderPage(browser, tabId, restore, current, host) {
    const active = async () => {
        const tab = await browser.tabs.get(tabId).catch(() => null);
        return current() && tab?.active && tab.status !== 'loading' ? tab : null;
    };
    if (!(await active())) return;
    for (let attempt = 0; attempt < 2; attempt++) {
        if (!current()) return;
        const reply = await browser.tabs
            .sendMessage(
                tabId,
                { action: 'pontixReaderReady', restore },
                { frameId: 0 },
            )
            .catch(() => null);
        if (reply?.ready) return;
        if (!attempt) await new Promise((resolve) => setTimeout(resolve, 450));
    }
    const tab = await active();
    if (!tab) return;
    const restricted = tab.url && !/^https?:/.test(tab.url);
    const paste = host.querySelector('#empty-paste');
    if (!paste) return;
    host.replaceChildren(el('h2', msg('Выделение недоступно')));
    if (!restricted) {
        host.append(
            el(
                'p',
                msg('Эта вкладка не отвечает Pontix. После обновления страницы выделите текст снова.'),
                'muted',
            ),
            button(
                msg('Обновить страницу'),
                async () => {
                    if (await active()) await browser.tabs.reload(tabId).catch(() => {});
                },
                'soft',
                'refresh-page',
            ),
        );
        paste.className = 'muted';
    }
    host.append(paste);
}

// Keep at most one completed view per tab for the lifetime of this panel.
// Chrome supplies a new binding on return. Never replace it with a cached one.
export function tabTranslations() {
    const views = new Map();
    function key(s, scope, targets) {
        const binding = s.sourceBinding;
        if (!scope || !Number.isInteger(s.tabId) || !binding?.navigationId || !s.selectedText) return;
        return JSON.stringify([
            scope.key, targets, s.url, s.frameId, binding.documentId, binding.navigationId,
            binding.source?.languageCode, binding.contextHash, binding.charStart, binding.charEnd,
            s.selectedText, s.sentence, s.languageCode,
        ]);
    }
    return {
        clear: () => views.clear(),
        forget: id => views.delete(id),
        save(root, scope, targets, view) {
            const identity = key(root, scope, targets);
            if (!identity || !view.permitted) return;
            const complete = targets.every(code => view.plainMode || !view.aligned
                ? view.plainResults.get(code)?.result?.translatedText
                : view.aligned.translations.some(row => row.target === code));
            if (!complete) return;
            views.delete(root.tabId);
            views.set(root.tabId, { identity, view });
            if (views.size > 8) views.delete(views.keys().next().value);
        },
        take(s, scope, targets) {
            const saved = views.get(s.tabId);
            views.delete(s.tabId);
            if (s.restored && saved && saved.identity === key(s, scope, targets)) return saved.view;
        },
    };
}
