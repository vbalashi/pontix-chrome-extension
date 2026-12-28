import { el, languages, button } from './readerSettings.js';
import { phraseInput } from './readingAccess.js';

const same = (a, b) => a?.trim().normalize('NFC').toLowerCase() === b?.trim().normalize('NFC').toLowerCase();

// Render text only. In Russian and Ukrainian notes, Latin examples can be
// distinguished even when the translator omitted quotation marks.
export function putEmphasis(host, text, target) {
    host.replaceChildren();
    const mixed = target === 'ru' || target === 'uk';
    const latin = /[\p{Script=Latin}\p{M}]+(?:[ ’'\-][\p{Script=Latin}\p{M}]+)*/gu;
    function appendPlain(chunk) {
        if (!mixed) return host.append(chunk);
        let cursor = 0;
        for (const match of chunk.matchAll(latin)) {
            host.append(chunk.slice(cursor, match.index), el('em', match[0], 'note-source'));
            cursor = match.index + match[0].length;
        }
        host.append(chunk.slice(cursor));
    }
    let end = 0;
    for (const match of text.matchAll(/\*\*([^*\n]{1,300})\*\*|«([^«»\n]{1,160})»/gu)) {
        const word = match[1] || match[0];
        appendPlain(text.slice(end, match.index));
        const source = mixed && /\p{Script=Latin}/u.test(word) && !/\p{Script=Cyrillic}/u.test(word);
        host.append(el(source ? 'em' : 'strong', word, source ? 'note-source' : ''));
        end = match.index + match[0].length;
    }
    appendPlain(text.slice(end));
}

const parts = {
    'глагол': ['verb', 'v', 'ww', 'werkwoord', 'глагол'],
    'глагольное выражение': ['verb phrase', 'verbal phrase'],
    'существительное': ['noun', 'n', 'zelfstandig naamwoord', 'существительное'],
    'прилагательное': ['adjective', 'adj', 'bijvoeglijk naamwoord', 'прилагательное'],
    'наречие': ['adverb', 'adv', 'bijwoord', 'наречие'],
    'местоимение': ['pronoun', 'voornaamwoord', 'местоимение'],
    'предлог': ['preposition', 'voorzetsel', 'предлог'],
    'союз': ['conjunction', 'voegwoord', 'союз'],
    'артикль': ['article', 'lidwoord', 'артикль'],
    'выражение': ['phrase', 'idiom', 'expression', 'выражение'],
};

export function paintSource(host, code, info, term) {
    const known = code && code !== 'auto' && code !== 'und';
    const name = known ? languages[code] || code.toUpperCase() : 'Язык не определён';
    host.title = known ? 'Язык оригинала · ' + code.toUpperCase() : name;
    const pos = info?.partOfSpeech?.toLowerCase().trim().replace(/\.$/, '');
    const part = Object.keys(parts).find((key) => parts[key].includes(pos));
    host.replaceChildren(name + (part && !info.suggestedForm ? ' · ' + part : ''));
    if (info?.lemma && !same(info.lemma, term)) {
        const verb = part === 'глагол' || part === 'глагольное выражение';
        const label = info.suggestedForm ? 'Возможная форма' : verb ? 'Инфинитив' : 'Начальная форма';
        const form = el('span', label + ' ', 'source-form');
        const lemma = el('strong', info.lemma);
        lemma.lang = known ? code : '';
        form.append(lemma);
        host.append(form);
    }
}

export function decorateResults(panel, targets, info, plainResults, source, term, alignedNotes) {
    for (const row of panel.querySelectorAll('.translation')) {
        const code = row.dataset.target;
        const tag = row.querySelector('.tag');
        const translation = row.querySelector('.translated');
        const explain = source === code;
        const single = targets.length === 1;
        tag.textContent = explain
            ? (single ? '' : code.toUpperCase() + ' · ') + 'Толкование'
            : single ? 'Здесь' : code.toUpperCase();
        tag.classList.toggle('context-label', single || explain);
        tag.classList.toggle('meaning-label', explain);
        tag.title = languages[code] || code;
        if (!translation) continue;
        // Older plain responses can echo the selection and put the meaning in the note.
        // Keep the original result intact for a change of target order or language detection.
        const echo = explain && same(translation.textContent, term);
        const note = row.querySelector('.reading-note');
        translation.hidden = echo;
        if (note) note.classList.toggle('definition-note', echo);
        const fallback = row.querySelector('.meaning-fallback');
        if (echo && (!note || note.closest('details'))) {
            const text = plainResults.get(code)?.result?.translatorComment || alignedNotes?.find((r) => r.target === code)?.note;
            const line = fallback || el('span', '', 'meaning-fallback');
            line.lang = code;
            line.dir = 'auto';
            if (text) putEmphasis(line, text, code);
            else line.textContent = 'Нет пояснения для этого фрагмента.';
            line.classList.toggle('meaning-unavailable', !text);
            if (!fallback) translation.after(line);
        } else fallback?.remove();
        const extra = note?.closest('details');
        if (extra) extra.hidden = echo;
        const usual = !explain && targets[0] === code && info?.usual;
        const literal = !explain && plainResults.get(code)?.result?.literalTranslatedText;
        const lines = [
            ['usual', 'Обычно', usual],
            ['literal', 'Буквально', literal && !same(literal, usual || '') ? literal : ''],
        ];
        for (const [type, label, text] of lines) {
            const old = row.querySelector('.' + type);
            if (!text || same(text, translation.textContent)) {
                old?.remove();
                continue;
            }
            if (old?.lastChild?.textContent === text) continue;
            const line = el('div', '', type);
            line.append(el('span', label), el('bdi', text));
            old?.remove();
            // Group both dictionary comparisons above the explanatory note.
            const previous = type === 'literal' && row.querySelector('.usual');
            (previous || translation).after(line);
        }
    }
}

// Offer the adjacent clause only when a visible selection straddles a break.
// A user must explicitly request it. All offsets are UTF-16 in the actual sentence.
export function clauseSelection(input) {
    const { text, context, start } = phraseInput(input);
    if (!text || text === context || input.manual) return null;
    const matches = [...text.matchAll(/[—–]\s*/gu)];
    const boundary = matches.at(-1);
    if (!boundary || !/\p{L}/u.test(text.slice(0, boundary.index))) return null;
    const offset = start + boundary.index + boundary[0].length;
    const fragment = context.slice(offset, start + text.length);
    if (!/\p{L}/u.test(fragment)) return null;
    const clause = context
        .slice(offset)
        .split(/[.!?;,:…—–”»\n]/u)[0]
        .trimEnd();
    if (
        !clause.startsWith(fragment) ||
        clause.length <= fragment.trim().length ||
        clause.length > 300 ||
        !/\p{L}/u.test(clause.slice(fragment.length)) ||
        clause.split(/\s+/u).length > 25
    )
        return null;
    return { ...input, selectedText: clause, readingOffset: offset, originalText: text };
}

export function markSelection(host, input) {
    const { text, context, start } = phraseInput(input);
    if (
        !text ||
        text === context ||
        context.slice(start, start + text.length) !== text ||
        host.textContent !== context
    )
        return;
    let offset = 0;
    const nodes = [];
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
        const length = node.length;
        const from = Math.max(start - offset, 0),
            to = Math.min(start + text.length - offset, length);
        if (to > from) {
            const marked = node.splitText(from);
            marked.splitText(to - from);
            marked.replaceWith(el('mark', marked.data));
        }
        offset += length;
    }
}

// A construction in the comment can be looked up explicitly. Keep the
// original words, including gaps, and reject markup or unrelated quotations.
export function offerExpression(panel, original, open) {
    const words = new Set(original.toLowerCase().match(/[\p{L}\p{M}]+/gu));
    for (const node of panel.querySelectorAll('.reading-note strong, .reading-note .note-source')) {
        const term = node.textContent.replace(/^«|»$/gu, '').trim();
        if (!/^[\p{L}\p{M} ’'–-]{1,70}(?:…|\.\.\.)[\p{L}\p{M} ’'–-]{1,70}$/u.test(term)) continue;
        if (
            !term
                .toLowerCase()
                .split(/\s+/u)
                .some((word) => word.length > 2 && words.has(word))
        )
            continue;
        const link = button(node.textContent, () => open(link, term), 'expression-link');
        link.title = 'Найти выражение в словаре';
        link.setAttribute('aria-label', link.title + ' · ' + term);
        node.replaceWith(link);
    }
}
