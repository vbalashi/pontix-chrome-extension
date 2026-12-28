import { msg, attribute } from './readingLocale.js';
import { button, el } from './readerSettings.js';
import { selectionLanguage } from './readingAccess.js';

// A drag through a word link selects text. A click still opens that word.
export function watchFragments(available, choose) {
    const pop = el('div', '', 'fragment-pop');
    pop.hidden = true;
    document.body.append(pop);
    let anchor,
        editing = false,
        dragging = false;
    function close() {
        pop.hidden = true;
        editing = false;
        anchor = null;
        pop.replaceChildren();
    }
    function position() {
        if (!anchor || pop.hidden) return;
        const above = anchor.top - pop.offsetHeight - 6;
        const below = anchor.bottom + 6;
        const preferBelow = editing && innerHeight - anchor.bottom >= anchor.top;
        const top = !preferBelow && above >= 8 ? above : Math.min(below, innerHeight - pop.offsetHeight - 8);
        const left = (anchor.left + anchor.right - pop.offsetWidth) / 2;
        pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, left)) + 'px';
        pop.style.top = Math.max(8, top) + 'px';
    }
    new ResizeObserver(position).observe(pop);
    function openFragment(term, place, root) {
        editing = true;
        const head = el('div', '', 'fragment-title');
        const cancel = button('×', close);
        attribute(cancel, 'aria-label', msg('Закрыть'));
        head.append(el('strong', term), cancel);
        const slot = el('div');
        slot.setAttribute('aria-live', 'polite');
        pop.replaceChildren(head, slot);
        pop.hidden = false;
        document.getSelection()?.removeAllRanges();
        choose({ term, place, language: root.lang, context: root.textContent, slot, close });
        position();
        cancel.focus({ preventScroll: true });
    }
    // A quoted construction is a suggested dictionary query, never a new page range.
    close.expression = (trigger, term) => {
        if (!available() || !trigger.isConnected || !document.getSelection()?.isCollapsed) return;
        anchor = trigger.getBoundingClientRect();
        openFragment(term, 'source', trigger);
    };
    function inspect() {
        if (editing || dragging) return;
        close();
        const sel = document.getSelection();
        if (!available() || !sel?.rangeCount || sel.isCollapsed) return;
        const range = sel.getRangeAt(0);
        const container = range.commonAncestorContainer;
        const root = (container.nodeType === 1 ? container : container.parentElement)?.closest(
            '#selection, .translation .reading-note, .translation .translated',
        );
        if (!root || root.closest('[hidden]')) return;
        const term = sel
            .toString()
            .trim()
            .replace(/\s+/gu, ' ')
            .replace(/^[«“”"‘’(]+|[»“”"‘’).,;:!?]+$/gu, '')
            .trim();
        if (!/\p{L}/u.test(term) || term.length > 300 || term.split(/\s+/u).length > 25) return;
        anchor = range.getBoundingClientRect();
        if (!anchor.width || !anchor.height) return;
        const place = root.matches('.translated')
            ? 'translation'
            : root.matches('.reading-note')
              ? 'note'
              : 'source';
        const start = button(
            term.includes(' ') ? msg('Сохранить фразу') : msg('Сохранить слово'),
            () => {
                openFragment(term, place, root);
            },
            '',
            'save-fragment',
        );
        start.onmousedown = (e) => e.preventDefault();
        pop.append(start);
        pop.hidden = false;
        position();
    }
    document.addEventListener(
        'pointerdown',
        (e) => {
            if (pop.contains(e.target)) return;
            dragging = true;
            close();
        },
        true,
    );
    document.addEventListener(
        'pointerup',
        (e) => {
            dragging = false;
            if (!pop.contains(e.target)) inspect();
        },
        true,
    );
    document.addEventListener('pointercancel', () => {
        dragging = false;
        close();
    });
    document.addEventListener('selectionchange', inspect);
    document.addEventListener(
        'click',
        (e) => {
            if (e.detail && e.target.closest('.word') && !document.getSelection()?.isCollapsed) {
                e.preventDefault();
                e.stopPropagation();
            }
        },
        true,
    );
    document.addEventListener(
        'keydown',
        (e) => {
            if (e.key === 'Escape' && !pop.hidden) {
                e.stopPropagation();
                close();
            }
        },
        true,
    );
    document.querySelector('main').addEventListener('scroll', close);
    window.addEventListener('resize', close);
    return close;
}

// A comment can quote a reconstructed expression with intervening words
// removed. Use the book for language evidence, never as a fabricated offset.
export async function fragmentSource(fragment, selection, known) {
    if (fragment.place === 'translation') return fragment.language;
    const detect = (text) => chrome.i18n.detectLanguage(text);
    const context = selection.sentence || selection.selectedText;
    const words = (text) => text.toLowerCase().match(/[\p{L}\p{M}]+/gu) || [];
    const originals = new Set(words(context));
    const tokens = words(fragment.term);
    const fromBook =
        fragment.place === 'source' || tokens.filter((w) => originals.has(w)).length > tokens.length / 2;
    if (fromBook && known && known !== 'auto') return known;
    const source = await selectionLanguage(
        {
            selectedText: fragment.term,
            sentence: fromBook ? context : undefined,
            sourceBinding: fromBook ? selection.sourceBinding : undefined,
        },
        detect,
    );
    if (source !== 'auto') return source;
    if (!fromBook) return fragment.language || 'auto';
    return selectionLanguage({ selectedText: context }, detect);
}
