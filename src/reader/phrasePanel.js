import { msg } from './readingLocale.js';
// One selection, one ephemeral response. Hover, word navigation and return are local.
import { putEmphasis } from './readingPresentation.js';
import { button, el } from './readerSettings.js';

// One visible explanation follows the first target, independent of response
// order. A secondary-only note remains available without another translation.
export function syncNotes(host, targets, getNote) {
    const notes = targets.map((target) => getNote(target)?.trim());
    const index = notes.findIndex(Boolean);
    for (const block of host.querySelectorAll('.translation')) {
        const target = block.dataset.target;
        const old = block.querySelector('.reading-note');
        if (targets[index] !== target) {
            (old?.closest('details') || old)?.remove();
            continue;
        }
        const collapsed = index > 0;
        if (old && old.dataset.original === notes[index] && !!old.closest('details') === collapsed) continue;
        (old?.closest('details') || old)?.remove();
        const note = el('p', '', 'muted reading-note');
        note.dataset.original = notes[index];
        putEmphasis(note, notes[index], target);
        note.lang = target;
        note.dir = 'auto';
        const body = block.querySelector(':scope > div');
        if (!index) body.append(note);
        else {
            const more = el('details', '', 'other-note');
            more.append(el('summary', msg('Пояснение · {0}', target.toUpperCase())), note);
            body.append(more);
        }
    }
}

export function renderPhrase({
    host,
    heading,
    tools,
    text,
    context,
    result,
    clear,
    lookup,
    onView,
    initialWord,
}) {
    const words = Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu));
    const { source, translations } = result;
    const tip = el('div', '', 'phrase-gloss');
    tip.id = 'phrase-gloss';
    tip.setAttribute('role', 'tooltip');
    function hide() {
        tip.hidden = true;
        for (const node of document.querySelectorAll('.aligned-word.chosen')) {
            node.classList.remove('chosen');
            node.removeAttribute('aria-describedby');
        }
    }
    function wire(node, ids) {
        node.dataset.ids = ids.join(',');
        node.classList.add('aligned-word');
        const show = () => {
            hide();
            for (const word of document.querySelectorAll('.aligned-word')) {
                if (word.dataset.ids.split(',').some((i) => ids.includes(Number(i))))
                    word.classList.add('chosen');
            }
            tip.replaceChildren(el('strong', ids.map((id) => words[id][0]).join(' … ')));
            for (const row of translations) {
                const linked = row.segments
                    .filter((segment) => segment.ids.some((id) => ids.includes(id)))
                    .map((segment) => segment.text.trim())
                    .join(' ');
                const gloss =
                    ids.length > 1 && linked ? linked : ids.map((id) => row.glosses[id]).join(' · ');
                tip.append(el('div', row.target.toUpperCase() + '   ' + gloss));
            }
            node.setAttribute('aria-describedby', tip.id);
            tip.hidden = false;
            const r = node.getBoundingClientRect();
            tip.style.left = Math.max(6, Math.min(innerWidth - tip.offsetWidth - 6, r.left)) + 'px';
            tip.style.top =
                Math.max(
                    4,
                    r.top > tip.offsetHeight + 8
                        ? r.top - tip.offsetHeight - 6
                        : Math.min(innerHeight - tip.offsetHeight - 4, r.bottom + 6),
                ) + 'px';
        };
        node.onmouseenter = node.onfocus = show;
        node.onmouseleave = node.onblur = hide;
        node.onkeydown = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                hide();
            }
        };
    }
    function draw(id) {
        hide();
        clear();
        heading.replaceChildren();
        host.replaceChildren(tip);
        tools.replaceChildren();
        const child = id !== undefined;
        const term = child ? words[id][0] : text;
        if (child) {
            heading.append(term);
            const back = button(
                msg('← К фразе'),
                () => {
                    draw();
                    heading.querySelectorAll('.word')[id]?.focus({ preventScroll: true });
                },
                'muted back-phrase',
            );
            tools.append(back);
            back.focus({ preventScroll: true });
        } else {
            let end = 0;
            if (onView && words.length === 1) {
                heading.append(text);
                end = text.length;
            } else
                words.forEach((match, j) => {
                    const node = button(match[0], () => draw(j), 'word');
                    wire(node, [j]);
                    heading.append(text.slice(end, match.index), node);
                    end = match.index + match[0].length;
                });
            heading.append(text.slice(end));
        }
        for (const row of translations) {
            const block = el('section', '', 'translation');
            block.dataset.target = row.target;
            const body = el('div'),
                translation = el('div', '', 'translated');
            translation.lang = row.target;
            translation.dir = 'auto';
            if (child) translation.textContent = row.glosses[id];
            else
                for (const { text: part, ids } of row.segments) {
                    if (!ids.length) {
                        translation.append(part);
                        continue;
                    }
                    const node =
                        ids.length === 1 ? button(part, () => draw(ids[0]), 'word') : el('span', part);
                    wire(node, ids);
                    translation.append(node);
                }
            body.append(translation);
            if (!child && row.note && !onView) body.append(el('p', row.note, 'muted'));
            block.append(el('span', row.target.toUpperCase(), 'tag'), body);
            host.append(block);
        }
        if (onView && !child)
            syncNotes(
                host,
                translations.map((r) => r.target),
                (target) => translations.find((r) => r.target === target)?.note,
            );
        if (lookup) {
            const save = button(
                msg('Выбрать значение для сохранения'),
                () => {
                    save.disabled = true;
                    lookup(term, source, context).finally(() => {
                        save.disabled = false;
                    });
                },
                'soft',
            );
            host.append(save, el('small', msg('Для поиска 2000nl получит выделение и предложение.')));
        }
        if (onView) onView(term, source, id);
        if (!onView && !child && context !== text) {
            const d = el('details');
            d.append(el('summary', msg('Предложение в книге')), el('p', context));
            host.append(d);
        }
    }
    draw(initialWord);
}
