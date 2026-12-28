import { msg, textNode, write, attribute, uiLocale } from './readingLocale.js';
import { button, el, languages, select } from './readerSettings.js';

export { showLibrary } from './readingHistory.js';

const distinctLemma = (item, selection) =>
    item.headword.normalize('NFC').toLowerCase() !== selection.selectedText.normalize('NFC').toLowerCase();
const capitalize = (text) => text.replace(/^\p{Ll}/u, (first) => first.toUpperCase());
const senses = (n) => () => {
    const form = new Intl.PluralRules(uiLocale()).select(n);
    return msg(form === 'one' ? '{0} значение' : form === 'few' ? '{0} значения' : '{0} значений', n)();
};
const common = (rows, key) => (rows.length && rows.every((r) => r[key] === rows[0][key]) ? rows[0][key] : '');
const needsTranslation = (item, target) =>
    item.entryId &&
    item.requestedTranslation !== target &&
    item.languageCode !== target &&
    ((item.definition && !item.description) ||
        (item.example && !item.exampleTranslation) ||
        (!item.label && !item.description));
const localized = (tag, text, cls, lang) => {
    const node = el(tag, text, cls);
    node.lang = lang;
    node.dir = 'auto';
    return node;
};

function loading(host, text) {
    const box = el('div', text, 'sense-box sense-loading');
    box.setAttribute('role', 'status');
    box.append(el('div'), el('div'), el('div'));
    host.replaceChildren(box);
}

function retry({ host, current }, message, text, again) {
    const box = el('div', '', 'sense-box');
    const status = el('div', message, 'sense-notice');
    status.setAttribute('role', 'status');
    box.append(
        status,
        button(
            text,
            () => {
                if (current()) again();
            },
            'sense-action sense-retry',
        ),
    );
    host.replaceChildren(box);
}

// The initial lookup only reads existing translations. A cache miss requires
// a separate user action, then polling can only observe that request.
async function localize({ reader, ownerId, current, target }, item, observeOnly) {
    const args = { ownerId, entryId: item.entryId, target, observeOnly };
    for (let attempt = 0; attempt < 5 && current(); attempt++) {
        const reply = await reader('meaningTranslation', args);
        if (!reply?.success || !current()) return;
        const { status, label, description, exampleTranslation } = reply.result;
        if (status === 'ready') {
            // A successful explicit request may yield only a heading. Do not
            // offer the same work again on this article when coverage is partial.
            if (!observeOnly) item.requestedTranslation = target;
            if (label) item.label = label;
            if (description) item.description = description;
            if (exampleTranslation) item.exampleTranslation = exampleTranslation;
            return true;
        }
        if (observeOnly || status !== 'pending') return;
        args.observeOnly = true;
        await new Promise((resolve) => setTimeout(resolve, 1500));
    }
}

// Prevent a redraw from dropping a pending add or repeating a translation.
function lockOthers(control) {
    const group = control.closest('.sense-list, .sense-single') || control.closest('.sense-article');
    const others = [...group.querySelectorAll('button:enabled')].filter((b) => b !== control);
    for (const other of others) other.disabled = true;
    return () => {
        for (const other of others) other.disabled = false;
    };
}

function translationButton(options, missing, refresh) {
    const { target, current } = options;
    const caption = missing.length > 1 ? msg('Перевести значения') : msg('Перевести значение');
    const control = button(
        msg('{0} · {1}', caption, target.toUpperCase()),
        async () => {
            if (control.disabled || !current()) return;
            control.disabled = true;
            write(control, msg('Переводим…'));
            const scope = { ...options, current: () => current() && control.isConnected };
            const release = lockOthers(control);
            const results = await Promise.all(missing.map((item) => localize(scope, item, false)));
            release();
            if (!scope.current()) return;
            if (!results.some(Boolean)) {
                write(control, msg('Перевод недоступен · Повторить'));
                control.disabled = false;
                return;
            }
            refresh();
        },
        'sense-link sense-translate',
    );
    return control;
}

function articleContent(box, item, target, showLemma) {
    const { languageCode, headword, label, description, definition, example, exampleTranslation } = item;
    if (showLemma) box.append(localized('span', headword, 'sense-lemma', languageCode));
    if (label) box.append(localized('span', capitalize(label), 'sense-name', target));
    if (definition) box.append(localized('div', definition, 'sense-definition', languageCode));
    if (description && description !== label && description !== definition)
        box.append(localized('div', description, 'sense-description', target));
    if (example) {
        const sample = el('div', '', 'sense-sample');
        sample.append(localized('div', example, 'sense-example', languageCode));
        if (exampleTranslation && exampleTranslation !== example)
            sample.append(localized('div', exampleTranslation, 'sense-example-translation', target));
        box.append(sample);
    }
    if (item.translationUnavailable) box.append(el('div', msg('Перевод статьи пока недоступен.'), 'sense-notice'));
}

// A history detail supplies no action. The same article body is used for
// previews, confirmed additions and the exact record opened from a receipt.
export function renderArticle(options) {
    const { host, item, target, heading, more, showLemma, action, reader } = options;
    const box = el('section', '', 'sense-box sense-article');
    if (heading) {
        const row = el('span', '', 'sense-header');
        row.append(el('span', heading, 'sense-caption'));
        box.append(row);
    }
    articleContent(box, item, target, showLemma);
    if (more) {
        // One native button for the full heading, never the example or save action.
        const toggle = button('', more.toggle, 'sense-more');
        toggle.setAttribute('aria-expanded', 'true');
        const row = box.querySelector('.sense-header');
        row.append(el('span', more.text, 'sense-link'));
        box.prepend(toggle);
        toggle.append(row, ...box.querySelectorAll('.sense-lemma, .sense-name'));
    }
    if (!action && reader && needsTranslation(item, target)) {
        const current = () => box.isConnected && (!options.current || options.current());
        box.append(translationButton({ ...options, current }, [item], () => renderArticle(options)));
    }
    if (action) box.append(action);
    host.replaceChildren(box);
    return box;
}

function option(item, target, caption, choose, mixed, showLemma, repeatedLabel) {
    const control = button('', choose, 'sense-option');
    control.setAttribute('aria-expanded', 'false');
    const body = el('span');
    const name =
        (repeatedLabel && item.description) ||
        item.label ||
        item.description ||
        item.definition ||
        item.example ||
        item.headword;
    if (showLemma) body.append(localized('span', item.headword, 'sense-lemma', item.languageCode));
    if (caption) body.append(el('span', caption, 'sense-context'));
    if (mixed)
        body.append(
            el('span', languages[item.languageCode] ? msg(languages[item.languageCode]) : item.languageCode.toUpperCase(), 'sense-caption'),
        );
    body.append(
        localized(
            'span',
            capitalize(name),
            'sense-name',
            item.label || item.description ? target : item.languageCode,
        ),
    );
    const detail = item.definition && name !== item.definition ? item.definition : item.example;
    if (detail && detail !== name) body.append(localized('span', detail, 'sense-summary', item.languageCode));
    if (item.already) body.append(el('span', msg('✓ Уже сохранено'), 'sense-already'));
    const arrow = el('span', '›', 'sense-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    control.append(body, arrow);
    return control;
}

function expiredManualInput(selection, reply) {
    return (
        (selection.manual || selection.sourceBinding?.manual) &&
        ['manual_expired', 'stale_selection'].includes(reply?.error)
    );
}

function saveAction(options, item, draft) {
    const { ownerId, selection, reader, current, onSaved, onRecord, readOnly } = options;
    if (!item.already && (readOnly || !selection.sourceBinding))
        return el('div', msg('Чтобы сохранить, выделите текст на странице.'), 'sense-notice');
    const status = el('div', '', 'sense-notice');
    status.setAttribute('role', 'status');
    const slot = el('div');
    let waiting = false;
    const control = button('', async () => {
        if (waiting || !control.isConnected || !current()) return;
        if (item.already) return onRecord?.({ ...item });
        waiting = true;
        status.textContent = '';
        control.setAttribute('aria-busy', 'true');
        control.setAttribute('aria-disabled', 'true');
        write(control, msg('Добавляем…'));
        const card = control.closest('.sense-article');
        const release = lockOthers(control);

        const { headword, languageCode } = item;
        const request = { ownerId, languageCode, headword, sourceBinding: selection.sourceBinding };
        const reply = draft
            ? await reader('generated', { ...request, draft })
            : await reader('add', { ...request, entryId: item.entryId, learn: false });
        release();
        if (!current() || !control.isConnected) return;
        waiting = false;
        control.removeAttribute('aria-busy');
        control.removeAttribute('aria-disabled');
        if (reply?.success) {
            item.already = true;
            item.listName = reply.result.listName;
            item.entryId = reply.result.entryId || item.entryId;
            draft = null;
            const badge = card.querySelector('.sense-draft');
            if (badge) write(badge, /\s/u.test(headword) ? msg('Выражение') : msg('Значение'));
            showAction();
            if (reply.result.recentFailed) write(status, msg('Сохранено, но дата добавления недоступна.'));
            onSaved?.({ ...reply.result, languageCode, headword, entryId: item.entryId, item: { ...item } });
            return;
        }
        if (reply?.error === 'created_not_collected' && reply.entryId) {
            // A draft is no longer a draft. Retry only collection membership.
            item.entryId = reply.entryId;
            draft = null;
            const badge = card.querySelector('.sense-draft');
            if (badge) write(badge, /\s/u.test(headword) ? msg('Выражение') : msg('Значение'));
            write(status, msg('Статья создана. Осталось добавить её в сохранённое.'));
            write(control, msg('Завершить добавление'));
            return;
        }
        if (expiredManualInput(selection, reply)) {
            control.hidden = true;
            write(status, msg('Проверьте значение ещё раз.'));
            slot.append(
                button(
                    msg('Повторить поиск'),
                    () => current() && chooseMeaning(options),
                    'sense-link sense-retry',
                ),
            );
            return;
        }
        const reason = {
            existing_entry: msg('Нашлась готовая статья. Проверьте её перед добавлением.'),
            stale_selection: msg('Выделите фрагмент ещё раз.'),
            choose_list: msg('Не удалось определить, куда добавить значение.'),
            busy: msg('Дождитесь окончания предыдущего добавления.'),
        };
        write(status, reason[reply?.error] || msg('Не удалось подтвердить добавление. Проверьте словарь ещё раз.'));
        if (reply?.error === 'busy') return showAction();
        control.hidden = true;
        if (reply?.error !== 'stale_selection')
            slot.append(
                button(
                    msg('Проверить словарь'),
                    () => current() && chooseMeaning(options),
                    'sense-link sense-retry',
                ),
            );
    });
    function showAction() {
        control.className = item.already ? 'sense-action sense-saved' : 'sense-action sense-add';
        const brand = el('span', '2000', 'sense-brand');
        brand.append(el('span', 'nl'));
        if (item.already) {
            control.replaceChildren(el('span', '✓', 'sense-tick'), textNode(msg('Сохранено в ')), brand, el('span', '›'));
            attribute(control, 'aria-label', msg('Сохранено в 2000nl. Открыть запись'));
            attribute(control, 'title', msg('Открыть сохранённое значение'));
            const destination = [item.listName, options.accountEmail].filter(Boolean).join(' · ');
            if (destination) slot.append(el('small', destination, 'sense-destination'));
        } else {
            const verb = draft ? msg('Создать статью в') : msg('Сохранить в');
            control.replaceChildren(textNode(verb), ' ', brand);
            attribute(control, 'title', draft
                ? msg('Создать статью и сохранить её в личной коллекции')
                : msg('Сохранить это значение в личной коллекции без начала обучения'));
        }
    }
    showAction();
    slot.append(control, status);
    return slot;
}

export function draftAccessNotice(access) {
    return access === 'premium_required'
        ? msg('Для подготовки статьи с ИИ нужен 2000nl Premium.')
        : msg('Подготовка статьи временно недоступна.');
}

function offerDraft(options, headword, context) {
    const { host, current, ownerId, selection, languageCode, target, reader, readOnly } = options;
    const multi = /\s/u.test(headword);
    const box = el('div', '', 'sense-box');
    box.append(
        el('div', multi ? msg('В словаре пока нет этой фразы') : msg('В словаре пока нет этого слова'), 'sense-name'),
    );
    host.replaceChildren(box);
    if (readOnly || !selection.sourceBinding) {
        box.append(el('div', msg('Чтобы сохранить, выделите текст на странице.'), 'sense-notice'));
        return;
    }
    if (headword.length > 300 || headword.split(/\s+/u).length > 25) {
        box.append(el('div', msg('Выделите часть выражения покороче.'), 'sense-notice'));
        return;
    }
    const access = options.draftAccess?.();
    if (languageCode === 'auto') {
        const source = select({ auto: msg('Уточните язык'), ...languages }, 'auto', msg('Язык оригинала'));
        source.onchange = () => {
            if (source.value !== 'auto' && current())
                chooseMeaning({ ...options, languageCode: source.value });
        };
        box.append(source);
        if (access !== 'allowed') box.append(el('div', draftAccessNotice(access), 'sense-notice sense-draft-access'));
        return;
    }
    if (options.dictionaryForm) {
        box.replaceChildren(
            el('div', msg('Возможная форма для словаря'), 'sense-caption'),
            localized('span', headword, 'sense-lemma', languageCode),
        );
    }
    const notice = context !== headword
        ? (multi ? msg('ИИ в 2000nl получит фразу и предложение.') : msg('ИИ в 2000nl получит слово и предложение.'))
        : (multi ? msg('ИИ в 2000nl получит фразу.') : msg('ИИ в 2000nl получит слово.'));
    async function prepare() {
        if (!current() || options.draftAccess?.() !== 'allowed') return;
        loading(host, msg('Готовим статью…'));
        const reply = await reader('articleDraft', {
            ownerId,
            languageCode,
            target,
            headword,
            context,
            sourceBinding: selection.sourceBinding,
        });
        if (!current()) return;
        if (reply?.error === 'existing_entry') return chooseMeaning(options);
        if ([401, 403].includes(reply?.status) || reply?.error === '2000nl_session_changed') {
            options.onDraftDenied(reply);
            return;
        }
        if (reply?.status === 503 || reply?.error === 'access_unavailable') {
            retry(options, draftAccessNotice(), msg('Повторить'), prepare);
            return;
        }
        if (expiredManualInput(selection, reply)) {
            retry(options, msg('Проверьте значение ещё раз.'), msg('Повторить поиск'), () => chooseMeaning(options));
            return;
        }
        if (reply?.error === 'stale_selection') {
            host.replaceChildren(el('div', msg('Выделите фрагмент ещё раз.'), 'sense-notice'));
            return;
        }
        if (!reply?.success || !reply.result?.item?.definition || !reply.result.draft) {
            retry(options, msg('Не удалось подготовить статью.'), msg('Повторить'), prepare);
            return;
        }
        const { item, draft } = reply.result;
        const card = renderArticle({
            host,
            item,
            target,
            showLemma: !host.closest('.fragment-pop') || distinctLemma(item, selection),
            heading: msg('Новая статья'),
            action: saveAction(options, item, draft),
        });
        card.querySelector('.sense-caption').classList.add('sense-draft');
        const action = card.querySelector('.sense-add');
        action?.focus({ preventScroll: true });
        action?.scrollIntoView({ block: 'nearest' });
    }
    if (access === 'allowed') {
        box.append(el('div', notice, 'sense-notice'));
        box.append(button(msg('Подготовить статью'), prepare, 'sense-action sense-prepare'));
    } else {
        box.append(el('div', draftAccessNotice(access), 'sense-notice sense-draft-access'));
    }
    if (options.dictionaryForm) {
        box.append(
            button(msg('Оставить как в тексте'), () => {
                if (current()) chooseMeaning({ ...options, dictionaryForm: undefined, exactOnly: true });
            }, 'sense-link sense-original'),
        );
    }
}

// A matching translation string does not identify a sense. An exact example
// can disambiguate a word only in the full sentence that contains it.
function contextMatch(rows, { confirmedEntryId, selection, languageCode }) {
    if (confirmedEntryId)
        return rows.find((item) => item.entryId === confirmedEntryId && !item.suggestedForm);
    const normalize = (text) => text?.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
    const context = normalize(selection.sentence);
    const term = normalize(selection.selectedText);
    if (!context || !term || context === term || languageCode === 'auto') return;
    const start = context.indexOf(term);
    if (start < 0 || start !== context.lastIndexOf(term)) return;
    if (
        /[\p{L}\p{N}\p{M}]$/u.test(context.slice(0, start)) ||
        /^[\p{L}\p{N}\p{M}]/u.test(context.slice(start + term.length))
    )
        return;
    const matched = rows.filter(
        (item) =>
            !item.suggestedForm && item.languageCode === languageCode && normalize(item.example) === context,
    );
    if (matched.length === 1) return matched[0];
}

// Animate the measured rows, including the one closing above the new choice.
// Keep the clicked row in view without scrolling the whole article into place.
function revealChoice(host, before, index, opening) {
    const rows = [...host.querySelectorAll('.sense-row')];
    const row = rows[index];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scroller = host.closest('.fragment-pop, main');
    const changed = rows.map((node) => [
        node,
        before.get(node.dataset.entry),
        node.getBoundingClientRect().height,
    ]);
    if (!reduce) {
        for (const [node, from, to] of changed) {
            if (from === to) continue;
            const motion = { duration: 180, easing: 'cubic-bezier(.2,.7,.25,1)' };
            node.animate(
                [{ height: (from || 0) + 'px', overflow: 'clip' }, { height: to + 'px', overflow: 'clip' }],
                motion,
            );
            node.firstElementChild.animate([{ opacity: 0.65 }, { opacity: 1 }], motion);
        }
    }
    host.style.removeProperty('min-height');
    const control = row.querySelector(opening ? '.sense-more' : '.sense-option');
    control?.focus({ preventScroll: true });
    if (!scroller || !control) return;
    const bounds = scroller.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    const shift = changed.slice(0, index).reduce((sum, [, from, to]) => sum + to - (from || 0), 0);
    const top = rect.top + (reduce ? 0 : shift);
    const preview = Math.min(changed[index][2], bounds.height - 16);
    const delta = Math.min(0, top - bounds.top - 8) || Math.max(0, top + preview - bounds.bottom + 8);
    if (!delta) return;
    if (reduce) {
        scroller.scrollTop += delta;
        return;
    }
    // A native smooth scroll requested up front is clamped to the old list
    // height. Follow the actual expansion instead. Stop on manual scrolling.
    const start = scroller.scrollTop;
    let previous = start;
    const animation = row.getAnimations()[0];
    function follow() {
        if (!row.isConnected || Math.abs(scroller.scrollTop - previous) > 1) return;
        const progress = animation?.effect.getComputedTiming().progress ?? 1;
        scroller.scrollTop = start + delta * progress;
        previous = scroller.scrollTop;
        if (progress < 1) requestAnimationFrame(follow);
    }
    requestAnimationFrame(follow);
}

function showChoices(options, rows) {
    const { host, target, current, onInfo } = options;
    const best = contextMatch(rows, options);
    const mixed = !common(rows, 'languageCode');
    const sameLemma = common(rows, 'headword');
    let active = best || (rows.length === 1 ? rows[0] : null);
    let list = !active;

    function draw() {
        if (!current()) return;
        const selected = active ? [active] : rows;
        const languageCode = common(selected, 'languageCode');
        if (languageCode)
            onInfo?.({
                lemma: common(selected, 'headword'),
                // Choosing a sense cannot establish its frequency or change the usual meaning.
                usual: common(rows, 'label'),
                partOfSpeech: common(selected, 'partOfSpeech'),
                suggestedForm: !!common(selected, 'suggestedForm'),
                languageCode,
            });
        const container = el('div', '', list && rows.length > 1 ? 'sense-list' : 'sense-single');
        host.replaceChildren(container);
        const missing = (list ? rows : selected).filter((item) => needsTranslation(item, target));
        if (list && rows.length > 1) {
            const header = el('div', '', 'sense-header');
            header.append(el('span', senses(rows.length), 'sense-caption'));
            if (missing.length) header.append(translationButton(options, missing, draw));
            container.append(header);
        }
        for (const [index, item] of rows.entries()) {
            if (!list && active !== item) continue;
            const part = el('div', '', 'sense-row');
            part.dataset.entry = item.entryId;
            container.append(part);
            function expand(next) {
                if (!current() || !part.isConnected) return;
                // A forced layout between removing and animating the last row
                // would otherwise clamp scrollTop to the smaller document.
                host.style.minHeight = host.getBoundingClientRect().height + 'px';
                const before = new Map(
                    [...container.querySelectorAll('.sense-row')].map((node) => [
                        node.dataset.entry,
                        node.getBoundingClientRect().height,
                    ]),
                );
                active = next;
                list = true;
                draw();
                revealChoice(host, before, index, !!next);
            }
            if (item !== active) {
                part.append(
                    option(
                        item,
                        target,
                        item === best ? msg('В этом тексте') : '',
                        () => expand(item),
                        mixed,
                        distinctLemma(item, options.selection) && (!sameLemma || !onInfo),
                        item.label && rows.some((other) => other !== item && other.label === item.label),
                    ),
                );
                continue;
            }
            const isPhrase = /\s/u.test(item.headword);
            const heading =
                item.suggestedForm && !onInfo
                    ? msg('Возможная форма')
                    : item === best
                      ? msg('В этом тексте')
                      : isPhrase
                        ? msg('Выражение')
                        : msg('Значение');
            const more = {
                text: list || rows.length === 1 ? msg('Свернуть  ⌃') : msg('Ещё {0} ⌄', senses(rows.length - 1)),
                toggle: () => expand(null),
            };
            const card = renderArticle({
                host: part,
                item,
                target,
                heading,
                more,
                showLemma: !onInfo && distinctLemma(item, options.selection),
                action: saveAction(options, item),
            });
            if ((!list || rows.length === 1) && missing.length)
                card.lastElementChild.before(translationButton(options, missing, draw));
        }
    }
    draw();
}

// Only a dictionary-confirmed inflection may suggest changing the final verb.
// The ending narrows requests. It never supplies the lemma or identifies a sense.
async function phraseHeadword(options, text, context) {
    const { ownerId, languageCode, target, reader, selection, onInfo } = options;
    if (languageCode !== 'nl' || selection.manual || !onInfo || options.exactOnly || options.dictionaryForm)
        return null;
    const match = /^((?:[\p{L}\p{M}'’-]+\s+){1,5})([\p{L}\p{M}]{3,}[dt])$/iu.exec(text);
    if (!match) return null;
    const reply = await reader('readingLookup', { ownerId, languageCode, target, text: match[2], context });
    const items = reply?.result?.items;
    if (!reply?.success || !Array.isArray(items) || reply.result.incomplete) return false;
    const words = items.filter((i) => ['exact', 'inflection'].includes(i.matchRelation));
    const lemma = common(words, 'headword');
    if (
        !words.some((i) => i.matchRelation === 'inflection') ||
        !words.every((i) => i.languageCode === 'nl' && /^(verb|werkwoord|ww\.?|v\.?)$/iu.test(i.partOfSpeech)) ||
        !lemma ||
        !/^[\p{L}\p{M}-]+en$/iu.test(lemma) ||
        lemma === match[2]
    )
        return null;
    const proposed = match[1] + lemma;
    return proposed.length <= 300 ? proposed : null;
}

export async function chooseMeaning(options) {
    const { selection, ownerId, languageCode, target, reader, host, current } = options;
    const text =
        options.dictionaryForm || selection.selectedText.replace(/^[\s«“”"‘’(]+|[\s»“”"‘’).,;:!?]+$/gu, '');
    if (!current()) return;
    if (!text) {
        host.replaceChildren();
        return;
    }
    const context = selection.sentence || selection.selectedText;
    loading(host, msg('Ищем значения…'));
    const reply = await reader('readingLookup', { ownerId, languageCode, target, text, context });
    if (!current()) return;
    const items = reply?.result?.items;
    const failed = () =>
        retry(options, msg('Не удалось проверить словарь.'), msg('Повторить поиск'), () => chooseMeaning(options));
    if (!reply?.success || !Array.isArray(items)) return failed();
    const matches = items.filter((item) => ['exact', 'inflection'].includes(item.matchRelation));
    const unique = new Map(matches.filter((item) => item.canCollect).map((item) => [item.entryId, item]));
    if (!unique.size) {
        if (matches.length || reply.result.incomplete) return failed();
        const dictionaryForm = await phraseHeadword(options, text, context);
        if (!current()) return;
        if (dictionaryForm === false) return failed();
        if (dictionaryForm) return chooseMeaning({ ...options, dictionaryForm });
        return offerDraft(options, text, context);
    }
    const rows = [...unique.values()];
    if (options.dictionaryForm) {
        for (const item of rows) item.suggestedForm = true;
    }
    await Promise.all(
        rows.filter((item) => needsTranslation(item, target)).map((item) => localize(options, item, true)),
    );
    if (current()) showChoices(options, rows);
}
