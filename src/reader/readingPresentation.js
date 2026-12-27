import { el, languages, button } from './readerSettings.js';
import { phraseInput } from './readingAccess.js';

const same = (a, b) => a?.trim().normalize('NFC').toLowerCase() === b?.trim().normalize('NFC').toLowerCase();

// Only basic paired emphasis is meaningful here. No server string becomes markup.
export function putEmphasis(host, text) {
    host.replaceChildren();
    let end = 0;
    for (const match of text.matchAll(/\*\*([^*\n]{1,300})\*\*|«([^«»\n]{1,160})»/gu)) {
        const word = match[1] || match[0];
        host.append(text.slice(end, match.index), el('strong', word));
        end = match.index + match[0].length;
    }
    host.append(text.slice(end));
}

export function paintSource(host, code, info, term) {
    const known = code && code !== 'auto';
    const name = known ? languages[code] || code.toUpperCase() : 'Язык не определён';
    host.title = known ? 'Язык оригинала · ' + code.toUpperCase() : name;
    host.replaceChildren();
    if (info?.lemma && !same(info.lemma, term)) {
        const verb = /^(verb|v\.?|ww\.?|werkwoord|глагол|verb phrase)$/iu.test(info.partOfSpeech || '');
        const lemma = el('strong', info.lemma);
        lemma.lang = known ? code : '';
        host.append(
            info.suggestedForm ? 'Возможная форма · ' : verb ? 'Инфинитив · ' : 'Начальная форма · ',
            lemma,
        );
        if (known) host.append(el('span', ' · ' + code.toUpperCase(), 'source-code'));
    } else host.textContent = name;
}

export function decorateResults(panel, targets, info, plainResults) {
    for (const row of panel.querySelectorAll('.translation')) {
        const code = row.dataset.target;
        const tag = row.querySelector('.tag');
        const translation = row.querySelector('.translated');
        tag.textContent = targets.length === 1 ? 'Здесь' : code.toUpperCase();
        tag.title = languages[code] || code;
        if (!translation) continue;
        const usual = targets[0] === code && info?.usual;
        const literal = plainResults.get(code)?.result?.literalTranslatedText;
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
            if (type === 'usual') translation.after(line);
            else translation.parentElement.append(line);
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
    for (const node of panel.querySelectorAll('.reading-note strong')) {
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
