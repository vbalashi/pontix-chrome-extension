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
                { action: 'pontixReaderReady', restore: restore && attempt === 0 },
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
