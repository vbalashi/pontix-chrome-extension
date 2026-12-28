// Runs in the content script's isolated world. No storage, messaging or page mutations.
globalThis.PontixReadingContext = (() => {
    const BLOCK = 'p,li,blockquote,td,th,pre,h1,h2,h3,h4,h5,h6,div,section,article,figcaption,body';
    const SKIP = 'script,style,noscript,template,textarea,input,select,[hidden],[aria-hidden="true"]';
    const NEARBY = 500;
    const MAX_SELECTION = 2000;
    const MAX_STEPS = 256;
    const UNSEGMENTED = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/u;
    let words;
    let sentences;

    function excluded(element) {
        if (element.matches(SKIP)) return true;
        const style = getComputedStyle(element);
        return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse';
    }

    function elementOf(node) {
        return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    }

    // Walk outward from a real DOM point. Stop at a block edge, even on a page
    // using one large reader container. Never serialize the entire article.
    function adjacent(node, offset, backwards) {
        const boundary = elementOf(node)?.closest(BLOCK) || node.getRootNode();
        let text = '';
        if (node.nodeType === Node.TEXT_NODE) {
            text = backwards ? node.data.slice(Math.max(0, offset - NEARBY), offset)
                : node.data.slice(offset, offset + NEARBY);
        }
        let next = node.childNodes[backwards ? offset - 1 : offset];
        for (let steps = 0; steps < MAX_STEPS && text.length < NEARBY; steps++) {
            if (!next) {
                if (!node || node === boundary) break;
                next = backwards ? node.previousSibling : node.nextSibling;
                node = node.parentNode;
                continue;
            }
            node = next;
            next = null;
            if (node.nodeType === Node.ELEMENT_NODE) {
                if (excluded(node)) continue;
                if (node.matches(BLOCK)) break;
                if (node.tagName !== 'BR') {
                    next = backwards ? node.lastChild : node.firstChild;
                    continue;
                }
            } else if (node.nodeType !== Node.TEXT_NODE) {
                continue;
            }
            const value = node.nodeType === Node.TEXT_NODE ? node.data : ' ';
            const remaining = NEARBY - text.length;
            text = backwards ? value.slice(-remaining) + text : text + value.slice(0, remaining);
        }
        return text;
    }

    // A native Range collapses line breaks and includes hidden descendants in
    // toString(). Reconstruct multi-node selections from the visible runs.
    function rangeText(range) {
        const root = range.commonAncestorContainer;
        const { startContainer, startOffset, endContainer, endOffset } = range;
        if (root.nodeType === Node.TEXT_NODE) return root.data.slice(startOffset, endOffset);

        // Start on the branch that contains the first character, not the first
        // page of a reader made of thousands of sibling spans.
        const firstChild = new Map([[startContainer, startContainer.childNodes[startOffset]]]);
        for (let node = startContainer; node !== root; node = node.parentNode) {
            firstChild.set(node.parentNode, node);
        }
        let text = '';
        let remaining = MAX_STEPS * 2;
        function visit(node) {
            remaining--;
            if (node.nodeType === Node.TEXT_NODE) {
                text += node.data.slice(node === startContainer ? startOffset : 0,
                    node === endContainer ? endOffset : undefined);
                return;
            }
            if (node !== root && node.nodeType === Node.ELEMENT_NODE) {
                if (excluded(node)) return;
                if (node.tagName === 'BR' || node.matches(BLOCK)) text += ' ';
            }
            let child = firstChild.has(node) ? firstChild.get(node) : node.firstChild;
            while (child && remaining > 0 && range.intersectsNode(child)) {
                visit(child);
                child = child.nextSibling;
            }
        }
        visit(root);
        // Never fall back to unfiltered range text when the walk is incomplete.
        return remaining > 0 ? text : '';
    }

    // Preserve deliberate selections in scripts without spaces. Join hyphenated
    // compounds and let the browser recognize apostrophes and combining marks.
    function completeWords(text, start, end) {
        words ??= new Intl.Segmenter(undefined, { granularity: 'word' });
        const segments = words.segment(text);
        const first = segments.containing(start);
        const last = segments.containing(end - 1);
        const expandable = part => part?.isWordLike && !UNSEGMENTED.test(part.segment);
        let left = expandable(first) ? first.index : start;
        let right = expandable(last) ? last.index + last.segment.length : end;
        const joiner = /[-‐‑]/;
        while (expandable(first) && joiner.test(text[left - 1])) {
            const previous = segments.containing(left - 2);
            if (!expandable(previous)) break;
            left = previous.index;
        }
        while (expandable(last) && joiner.test(text[right])) {
            const next = segments.containing(right + 1);
            if (!expandable(next)) break;
            right = next.index + next.segment.length;
        }
        if (right - left > end - start + 50 || right - left > MAX_SELECTION) return [start, end];
        return [left, right];
    }

    function excerpt(text, start, end, limit) {
        const middle = Math.floor((start + end - limit) / 2);
        let from = Math.max(0, Math.min(middle, text.length - limit));
        let to = Math.min(text.length, from + limit);
        if (/[\uDC00-\uDFFF]/.test(text[from])) from++;
        if (/[\uD800-\uDBFF]/.test(text[to - 1])) to--;
        while (from < start && /\s/.test(text[from])) from++;
        return { containerText: text.slice(from, to).trimEnd(), rangeStart: start - from, rangeEnd: end - from };
    }

    function sentenceAt(text, start, end) {
        let from = 0;
        let to = text.length;
        sentences ??= new Intl.Segmenter(undefined, { granularity: 'sentence' });
        for (const { index, segment } of sentences.segment(text)) {
            if (/\b(?:dr|mr|mrs|prof|dhr|mevr|mw|ds|ir)\.\s*$/i.test(segment)) continue;
            const boundary = index + segment.length;
            if (boundary <= start) from = boundary;
            if (boundary >= end) {
                to = boundary;
                break;
            }
        }
        return excerpt(text.slice(from, to), start - from, end - from, Math.max(NEARBY, end - start));
    }

    function capture(range, rendered) {
        const fallback = { selectedText: rendered, sentence: rendered, locator: {} };
        if (!range || range.collapsed || rendered.length > MAX_SELECTION) return fallback;
        // An invisible endpoint must not leak its prefix through adjacent().
        const checked = new Set();
        for (const endpoint of [range.startContainer, range.endContainer]) {
            for (let el = elementOf(endpoint); el && !checked.has(el); el = el.parentElement) {
                if (checked.size >= MAX_STEPS || excluded(el)) return null;
                checked.add(el);
            }
        }
        const raw = rangeText(range);
        const normalize = value => value.replace(/\u00ad/g, '').replace(/\s+/g, ' ');
        const selected = normalize(raw).trim();
        if (!selected) return null;
        if (selected.length > MAX_SELECTION) return { ...fallback, selectedText: selected };
        // If a reader renders different text than its DOM range, do not attach
        // text or offsets from an unrelated run to the browser selection.
        const visible = normalize(rendered).trim();
        if (selected !== visible && normalize(range.toString()).trim() !== visible) {
            return fallback;
        }
        // Include any whitespace captured by a native double-click before trimming.
        const left = normalize(adjacent(range.startContainer, range.startOffset, true) + (/^\s/.test(raw) ? ' ' : '')).trimStart();
        const right = normalize((/\s$/.test(raw) ? ' ' : '') + adjacent(range.endContainer, range.endOffset, false)).trimEnd();
        const text = left + selected + right;
        const [start, end] = completeWords(text, left.length, left.length + selected.length);
        const selectedText = text.slice(start, end);
        const sentence = sentenceAt(text, start, end);
        // When an occurrence is ambiguous in the displayed sentence, keep its
        // locator in that same text so the panel can highlight the exact match.
        const repeated = sentence.containerText.indexOf(selectedText) !== sentence.containerText.lastIndexOf(selectedText);
        return {
            selectedText,
            sentence: sentence.containerText,
            locator: repeated ? sentence : excerpt(text, start, end, Math.max(1000, end - start)),
        };
    }

    return Object.freeze({ capture, MAX_SELECTION });
})();
