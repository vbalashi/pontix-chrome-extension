import { checkReaderPage } from './readingConnection.js';
import { icon, themePicker, editLanguages, pasteText } from './readingControls.js';
import { button, el, languages } from './readerSettings.js';
import { watchFragments, fragmentSource, offerPersonalMeaning } from './readingFragment.js';
import { renderPhrase, syncNotes } from './phrasePanel.js';
import {
    selectionLanguage,
    accessScope,
    translateForReader,
    loadAligned,
    sentenceSelection,
} from './readingAccess.js';
import { showLibrary, chooseMeaning } from './readingLibrary.js';

const $ = (id) => document.getElementById(id);
export async function startReading({ command, reader, session, open, home, state, theme, toast }) {
    document.body.classList.add('reading-home');
    const account = () => (session.connected ? session.user?.id : null);
    const grants = new Set();
    let parentPhrase,
        alternate,
        expanded = false,
        plainResults,
        plainMode;
    function resetViews() {
        if (expanded) selection = alternate.selection;
        if (parentPhrase) selection = parentPhrase.selection;
        parentPhrase = undefined;
        expanded = false;
        alternate = undefined;
    }
    const preferences = (await chrome.storage.local.get('readingHome')).readingHome || {};
    state.theme = ['dark', 'light'].includes(preferences.theme) ? preferences.theme : 'system';
    theme();
    let targets = Array.isArray(preferences.targets)
        ? [...new Set(preferences.targets.filter((t) => Object.hasOwn(languages, t)))]
        : [];
    if (!targets.length) targets = ['ru', 'en'];
    const configured = Array.isArray(preferences.favorites)
        ? preferences.favorites.filter((c) => Object.hasOwn(languages, c))
        : [];
    let favorites = [...new Set([...(configured.length ? configured : ['ru', 'en', 'de']), ...targets])];
    let aligned,
        child,
        loadId = 0;
    let selection = {},
        revision = 0,
        permitted = false,
        busy = false,
        pendingSave = false;
    const panel = $('translations'),
        actions = $('tools'),
        details = $('dictionary');
    const controls = el('div', '', 'reading-controls');
    $('selection').before(controls);
    const originLabel = el('small', '', 'source-language');
    $('selection').after(originLabel);
    function showSource(code) {
        const known = code && code !== 'auto';
        const label = known ? languages[code] || code.toUpperCase() : 'Язык не определён';
        originLabel.textContent = label;
        originLabel.title = known ? 'Язык оригинала · ' + code.toUpperCase() : label;
        $('selection').lang = known ? code : '';
    }
    panel.after(actions);
    panel.setAttribute('aria-live', 'polite');
    const menu = el('div', '', 'reading-menu');
    menu.hidden = true;
    document.body.append(menu);
    const summary = () => {
        $('profiles').querySelector('span').textContent =
            targets.slice(0, 3).join(' · ').toUpperCase() +
            (targets.length > 3 ? ' +' + (targets.length - 3) : '');
    };
    function persist() {
        summary();
        chrome.storage.local
            .set({ readingHome: { targets, favorites, theme: state.theme } })
            .catch(() => toast('Не удалось запомнить настройки.', true));
    }
    function close() {
        menu.hidden = true;
        menu.replaceChildren();
        $('settings').setAttribute('aria-expanded', 'false');
        $('profiles').setAttribute('aria-expanded', 'false');
    }
    function popup(id) {
        if (!menu.hidden && menu.dataset.name === id) {
            close();
            return false;
        }
        close();
        menu.dataset.name = id;
        menu.hidden = false;
        $(id).setAttribute('aria-expanded', 'true');
        return true;
    }
    function languageMenu() {
        if (!popup('profiles')) return;
        if ($('reading').hidden && !$('translate-paste')) home();
        menu.append(el('small', 'Языки перевода'));
        const controls = new Map();
        function refresh() {
            for (const [code, { check, first, move }] of controls) {
                check.disabled = check.checked && targets.length === 1;
                first.hidden = code !== targets[0];
                move.hidden = targets.indexOf(code) <= 0;
            }
        }
        for (const code of [...targets, ...favorites.filter((c) => !targets.includes(c))]) {
            const row = el('div', '', 'reading-language'),
                label = el('label'),
                check = el('input');
            check.type = 'checkbox';
            check.value = code;
            check.checked = targets.includes(code);
            check.onchange = () => {
                targets = check.checked ? [...targets, code] : targets.filter((c) => c !== code);
                refresh();
                persist();
                if (permitted && !$('reading').hidden) {
                    details.replaceChildren();
                    renderTranslations();
                }
            };
            const first = el('small', 'Первым');
            const move = button('↑', () => {
                targets = [code, ...targets.filter((c) => c !== code)];
                if (permitted && !$('reading').hidden) {
                    details.replaceChildren();
                    renderTranslations();
                }
                check.focus({ preventScroll: true });
                refresh();
                persist();
            });
            move.setAttribute('aria-label', 'Показать первым — ' + languages[code]);
            controls.set(code, { check, first, move });
            label.append(check, document.createTextNode(languages[code]));
            row.append(label, first, move);
            menu.append(row);
        }
        refresh();
        menu.append(button('Настроить список', manageLanguages, 'manage-languages'));
    }
    function manageLanguages() {
        close();
        const page = open('Мои языки');
        editLanguages(page, favorites, (next) => {
            favorites = next;
            const remaining = targets.filter((c) => favorites.includes(c));
            if (remaining.length !== targets.length) {
                targets = remaining.length ? remaining : [favorites[0]];
                // Editing the list alone never authorizes a new translation.
                if (
                    remaining.length &&
                    permitted &&
                    remaining.every(
                        (code) =>
                            plainResults.has(code) || aligned?.translations.some((r) => r.target === code),
                    )
                )
                    renderTranslations();
                else {
                    resetViews();
                    pendingSave = false;
                    display();
                }
            }
            persist();
        });
    }
    function paste() {
        close();
        if ($('translate-paste')) return $('sheet').querySelector('textarea').retryPaste();
        pasteText(open('Вставить текст'), (text) => {
            pendingSave = false;
            resetViews();
            selection = { manual: true, selectedText: text };
            home();
            display();
            $('run')?.click();
        });
    }
    function signInPage(save) {
        close();
        const page = open(save ? 'Сохранить в 2000nl' : 'Войти в 2000nl');
        page.append(
            el(
                'p',
                save
                    ? 'Войдите, чтобы сохранить это значение в личной коллекции. После входа вы сможете выбрать его.'
                    : 'Учитываем предложение при переводе. Если у фразы есть пояснение, оно появится под переводом.',
            ),
            button('Войти в 2000nl', () => auth(save), 'primary', 'connect-sign-in'),
        );
    }
    async function auth(save = false) {
        if (busy) return;
        resetViews();
        const prev = selection,
            leaving = !!session.connected;
        busy = true;
        permitted = false;
        grants.clear();
        close();
        revision++;
        home();
        controls.replaceChildren();
        actions.replaceChildren();
        panel.replaceChildren(el('p', 'Подождите…', 'muted'));
        details.replaceChildren();
        const response = await command(leaving ? 'disconnect2000nl' : 'connect2000nl');
        const status = await command('get2000nlSession');
        Object.assign(session, { user: null, connected: false }, status?.session);
        busy = false;
        pendingSave = !!(save && prev === selection && session.connected);
        display();
        if (!response.success) toast(leaving ? 'Проверьте подключение аккаунта.' : 'Вход не завершён.', true);
    }
    function library() {
        close();
        if (!account()) return signInPage(false);
        showLibrary({ open, reader, ownerId: account() }).catch(() =>
            toast('Не удалось открыть список.', true),
        );
    }
    function options() {
        if (!popup('settings')) return;
        if (account()) menu.append(button('Мои слова и фразы', library, '', 'recent'));
        menu.append(
            button('Мои языки', manageLanguages, '', 'my-languages'),
            themePicker(state, (value) => {
                state.theme = value;
                theme();
                persist();
            }),
        );
        if (account())
            menu.append(
                button('Выйти из 2000nl', () => {
                    close();
                    const page = open('Выйти из 2000nl?');
                    page.append(
                        el('p', 'Слова останутся в аккаунте. После выхода будет доступен обычный перевод.'),
                        button('Выйти', () => auth(), 'primary', 'disconnect'),
                    );
                }),
            );
        else menu.append(button('Войти в 2000nl', () => signInPage(false), '', 'account-login'));
    }
    function snapshot() {
        return { selection, permitted, aligned, child, plainMode, plainResults };
    }

    // Plain results have no alignment. A deliberate click translates just the word.
    // Keep the phrase and any full sentence view for a request-free return.
    function plainWords(input) {
        const words = [...input.selectedText.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu)];
        if (words.length < 2) return;
        const heading = $('selection');
        heading.replaceChildren();
        let end = 0;
        for (const match of words) {
            const word = button(
                match[0],
                () => {
                    parentPhrase = { ...snapshot(), alternate, expanded, index: match.index };
                    alternate = undefined;
                    expanded = false;
                    selection = { ...input, selectedText: match[0], plainOnly: true };
                    display({ permitted: true });
                    $('back-phrase')?.focus({ preventScroll: true });
                },
                'word aligned-word',
            );
            word.dataset.offset = String(match.index);
            word.title = 'Перевести слово';
            heading.append(input.selectedText.slice(end, match.index), word);
            end = match.index + match[0].length;
        }
        heading.append(input.selectedText.slice(end));
    }

    function toPhrase() {
        const view = parentPhrase;
        parentPhrase = undefined;
        selection = view.selection;
        alternate = view.alternate;
        expanded = view.expanded;
        display(view);
        $('selection')
            .querySelector('[data-offset="' + view.index + '"]')
            ?.focus({ preventScroll: true });
    }

    function changeScope() {
        // Keep only these two views until the page selection or account changes.
        const previous = snapshot();
        const next = alternate || { selection: sentenceSelection(selection), permitted: true };
        alternate = previous;
        expanded = !expanded;
        selection = next.selection;
        display(next);
        $('sentence-toggle')?.focus({ preventScroll: true });
    }

    function display(view) {
        closeFragment();
        controls.replaceChildren();
        aligned = view?.aligned;
        child = view?.child;
        plainMode = view?.plainMode || selection.plainOnly;
        plainResults = view?.plainResults || new Map();
        document.body.dataset.connected = String(!!account());
        const rev = ++revision;
        permitted = false;
        close();
        toast('');
        for (const id of [
            'empty',
            'selection',
            'sentence',
            'translations',
            'questions',
            'dictionary',
            'tools',
        ])
            $(id).replaceChildren();
        const text = selection.selectedText;
        $('empty').hidden = !!text;
        $('active').hidden = !text;
        if (!text) {
            $('empty').append(
                el('h2', selection.error ? 'Выделите до 25 слов' : 'Выделите слово или фразу'),
                button('Вставить текст', paste, 'soft', 'empty-paste'),
            );
            return;
        }
        originLabel.textContent = '';
        detected = selectionLanguage(selection, (text) => chrome.i18n.detectLanguage(text));
        detected.then((code) => {
            if (rev === revision) showSource(aligned?.source || code);
        });
        $('selection').textContent = text;
        $('selection').classList.toggle('long', text.length > 55);
        if (busy) return;
        const scope = accessScope(selection, session);
        const connected = !!session.connected;
        if (connected && !account()) {
            actions.append(el('p', 'Подключите аккаунт заново.'));
            return;
        }
        const run = () => {
            if (rev !== revision || busy) return;
            if (permitted) return;
            permitted = true;
            actions.replaceChildren();
            const saveAfter = pendingSave;
            pendingSave = false;
            renderTranslations(saveAfter);
            if (connected || expanded) return;
            if (selection.sourceBinding) {
                const save = button('Сохранить', () => signInPage(true), 'primary', 'save-meaning');
                actions.append(save);
            }
            actions.append(button('С пояснением', () => signInPage(false), 'muted', 'explain-selection'));
        };
        if (parentPhrase) {
            controls.append(button('← К фразе', toPhrase, 'back-phrase', 'back-phrase'));
        } else if (!pendingSave && (expanded || sentenceSelection(selection))) {
            const clipped = selection.sentence?.length >= 498;
            const label = clipped ? 'Весь фрагмент ↗' : 'Всё предложение ↗';
            const toggle = button(expanded ? '← К выделению' : label, changeScope, '', 'sentence-toggle');
            toggle.title = expanded
                ? 'Вернуться к выделению'
                : clipped
                  ? 'Перевести доступный фрагмент'
                  : 'Перевести всё предложение';
            toggle.setAttribute('aria-describedby', 'translation-info');
            controls.append(toggle);
        }
        const note = el('div', '', 'reading-info');
        note.hidden = true;
        note.id = 'translation-info';
        const policy = connected
            ? '2000nl передаёт ИИ выделение и предложение для контекста. Перевод может сохраняться в аккаунте для повторного чтения.'
            : 'Google получает только текст, который вы переводите.';
        if (scope && !pendingSave) {
            const auto = button(
                'Автоперевод',
                () => {
                    if (rev !== revision || busy) return;
                    if (grants.has(scope.key)) grants.delete(scope.key);
                    else {
                        grants.add(scope.key);
                        run();
                    }
                    auto.setAttribute('aria-checked', String(grants.has(scope.key)));
                },
                'auto-read',
                'follow-site',
            );
            auto.setAttribute('role', 'switch');
            auto.setAttribute('aria-checked', String(grants.has(scope.key)));
            auto.setAttribute('aria-describedby', note.id);
            auto.title = 'Автоперевод действует на ' + scope.host + ', пока открыта панель';
            note.append(el('p', auto.title + '.'));
            controls.append(auto);
        }
        note.append(el('p', policy));
        const info = button(
            'i',
            () => {
                note.hidden = !note.hidden;
                info.setAttribute('aria-expanded', String(!note.hidden));
            },
            'info-button',
        );
        info.setAttribute('aria-label', 'Как работает перевод');
        info.setAttribute('aria-controls', note.id);
        info.setAttribute('aria-expanded', 'false');
        controls.append(info, note);
        if (view?.permitted || (scope && grants.has(scope.key) && !$('reading').hidden)) {
            run();
            return;
        }
        const submit = button(
            pendingSave ? 'Перевести и выбрать значение' : 'Перевести',
            run,
            'primary',
            'run',
        );
        submit.setAttribute('aria-describedby', note.id);
        actions.append(submit);
        if (pendingSave)
            actions.append(
                button(
                    'Отмена',
                    () => {
                        pendingSave = false;
                        display();
                    },
                    'muted',
                ),
            );
    }

    const closeFragment = watchFragments(
        () => permitted && account() && selection.sourceBinding && !$('reading').hidden && !busy,
        (fragment) => choose(fragment.term, undefined, fragment),
    );
    // A word gloss, an explanation or a translation of the surrounding
    // sentence is not an exact translation of a newly selected fragment.
    function exactTranslation(term, source) {
        if (source === 'auto' || term !== selection.selectedText.trim()) return;
        const languageCode = targets.find((t) => t !== source);
        if (!languageCode) return;
        const row = aligned?.translations.find((r) => r.target === languageCode);
        const text = (
            row
                ? row.segments.map((s) => s.text).join('')
                : plainResults.get(languageCode)?.result?.translatedText
        )?.trim();
        if (text && text.length <= 2000 && text !== term) return { languageCode, text };
    }
    async function choose(term = selection.selectedText, source, fragment) {
        const rev = revision,
            id = account(),
            slot = fragment?.slot || el('div');
        if (!permitted || !id || !selection.sourceBinding) return;
        if (!fragment) {
            details.replaceChildren(slot);
            if (term !== selection.selectedText) details.prepend(el('strong', term));
        }
        const current = () => rev === revision && slot.isConnected && account() === id;
        if (!fragment) slot.append(el('small', 'Ищем в словарях 2000nl…'));
        const known = source || aligned?.source || (await detected);
        if (!current()) return;
        const languageCode = fragment ? await fragmentSource(fragment, selection, known) : known || 'auto';
        if (!current()) return;
        const context =
            fragment &&
            (fragment.place === 'translation' ||
                (fragment.place === 'note' && fragment.language === languageCode && known !== languageCode))
                ? fragment.context
                : selection.sentence;
        await chooseMeaning({
            selection: { ...selection, selectedText: term, sentence: context },
            host: slot,
            ownerId: id,
            reader,
            languageCode,
            target: targets[0],
            hints: fragment
                ? {}
                : Object.fromEntries(
                      targets.map((code) => [
                          code,
                          panel
                              .querySelector('[data-target="' + code + '"] .translated')
                              ?.textContent?.trim(),
                      ]),
                  ),
            current,
            onMissing: (args) =>
                offerPersonalMeaning({
                    ...args,
                    translation: exactTranslation(args.selection.selectedText, languageCode),
                }),
            onSaved: (result) => {
                slot.replaceChildren(
                    el('p', result.already ? 'Это значение уже в 2000nl.' : 'Сохранено в 2000nl.', 'muted'),
                );
                const savedCode = result.languageCode || languageCode;
                if (savedCode && savedCode !== 'auto')
                    slot.append(el('small', 'Из Pontix · ' + savedCode.toUpperCase()));
                if (result.recentFailed) slot.append(el('p', 'Браузер не смог запомнить дату сохранения.'));
                else
                    slot.append(
                        button(
                            'Мои слова и фразы',
                            () => {
                                closeFragment();
                                library();
                            },
                            'muted',
                        ),
                    );
                if (fragment) return;
                const save = $('save-meaning');
                if (save) {
                    save.textContent = 'Сохранено';
                    save.disabled = true;
                }
            },
        });
        if (!fragment && current()) slot.scrollIntoView({ block: 'nearest' });
    }
    let detected;
    function expired(reply) {
        if (
            reply.status !== 401 &&
            !['missing_2000nl_session', 'invalid_grant', '2000nl_session_changed'].includes(reply.error)
        )
            return false;
        grants.clear();
        resetViews();
        permitted = false;
        revision++;
        aligned = child = undefined;
        $('selection').textContent = selection.selectedText;
        controls.replaceChildren();
        panel.replaceChildren(el('p', 'Войдите в 2000nl заново.'));
        details.replaceChildren();
        close();
        document.body.dataset.connected = 'false';
        session.connected = false;
        session.user = null;
        actions.replaceChildren(button('Войти в 2000nl', () => signInPage(false), 'soft'));
        return true;
    }
    async function alignedView(ownerId, saveAfter) {
        const rev = revision,
            attempt = ++loadId,
            input = selection;
        const current = () => rev === revision && attempt === loadId && account() === ownerId && permitted;
        const missing = targets.filter((t) => !aligned?.translations.some((r) => r.target === t));
        if (missing.length) {
            panel.replaceChildren(el('p', 'Переводим…', 'muted'));
            $('selection').textContent = input.selectedText;
            details.replaceChildren();
            actions.replaceChildren();
            const reply = await loadAligned({ reader, selection: input, ownerId, targets: missing, current });
            if (!reply || !current() || expired(reply)) return;
            if (reply.success && reply.result.translatedText) {
                plainResults.set(reply.result.target, reply);
                renderTranslations(saveAfter, true);
                return;
            }
            if (
                !reply.success ||
                reply.result.status === 'pending' ||
                (aligned && aligned.source !== reply.result.source)
            ) {
                const msg =
                    reply.status === 429
                        ? 'Слишком много запросов. Попробуйте позже.'
                        : reply.result?.status === 'pending'
                          ? 'Перевод ещё готовится.'
                          : 'Не удалось разобрать выделение.';
                panel.replaceChildren(
                    el('p', msg, 'muted'),
                    button('Повторить', () => alignedView(ownerId, saveAfter), 'soft'),
                );
                if (reply.status !== 429)
                    panel.append(
                        button(
                            'Обычный перевод',
                            () => {
                                loadId++;
                                aligned = child = undefined;
                                panel.replaceChildren();
                                renderTranslations(false, true);
                            },
                            'muted',
                        ),
                    );
                return;
            }
            if (!aligned) aligned = reply.result;
            else aligned.translations.push(...reply.result.translations);
        }
        const result = {
            source: aligned.source,
            translations: targets.map((t) => aligned.translations.find((r) => r.target === t)),
        };
        renderPhrase({
            host: panel,
            heading: $('selection'),
            tools: actions,
            text: input.selectedText,
            context: input.sentence || input.selectedText,
            result,
            initialWord: child,
            clear: () => {
                closeFragment();
                details.replaceChildren();
            },
            onView: (term, source, id) => {
                child = id;
                showSource(source);
                $('selection').classList.toggle('long', term.length > 55);
                if (!input.sourceBinding || (expanded && id === undefined)) return;
                actions.append(button('Сохранить', () => choose(term, source), 'primary', 'save-meaning'));
                if (saveAfter) {
                    saveAfter = false;
                    choose(term, source);
                }
            },
        });
    }
    function renderTranslations(saveAfter = false, plain = false) {
        closeFragment();
        if (plain) plainMode = true;
        if (account() && !plainMode) return alignedView(account(), saveAfter);
        if (panel.dataset.revision !== String(revision)) {
            panel.dataset.revision = String(revision);
            if (account()) {
                plainWords(selection);
                if (selection.sourceBinding && !expanded) {
                    actions.append(button('Сохранить', () => choose(), 'primary', 'save-meaning'));
                    if (saveAfter) choose();
                }
            }
        }
        const rev = revision,
            id = account(),
            input = selection;
        for (const node of [...panel.children]) if (!targets.includes(node.dataset.target)) node.remove();
        const updateNotes = () =>
            syncNotes(panel, targets, (code) => plainResults.get(code)?.result?.translatorComment);
        for (const target of targets) {
            const existing = [...panel.children].find((el) => el.dataset.target === target);
            if (existing) {
                panel.append(existing);
                continue;
            }
            const row = el('section', '', 'translation'),
                body = el('div');
            row.dataset.target = target;
            row.append(el('span', target.toUpperCase(), 'tag'), body);
            panel.append(row);
            const current = () => rev === revision && row.isConnected && account() === id && permitted;
            async function load() {
                body.replaceChildren(el('small', 'Переводим…'));
                const languageCode = await detected;
                if (!current()) return;

                const reply =
                    plainResults.get(target) ||
                    (await translateForReader({
                        reader,
                        selection: input,
                        languageCode,
                        ownerId: id,
                        target,
                        current,
                    }));
                if (!current() || !reply) return;
                if (!reply.success || !reply.result?.translatedText) {
                    if (id && expired(reply)) return;
                    body.replaceChildren(
                        el(
                            'p',
                            reply.status === 429
                                ? 'Слишком много запросов. Попробуйте позже.'
                                : reply.result?.status === 'pending'
                                  ? 'Перевод ещё готовится.'
                                  : 'Перевод недоступен.',
                            'muted',
                        ),
                        button('Повторить', load, 'soft'),
                    );
                    return;
                }
                plainResults.set(target, reply);
                const translated = el('div', reply.result.translatedText, 'translated');
                translated.lang = target;
                translated.dir = 'auto';
                body.replaceChildren(translated);
                updateNotes();
            }
            load();
        }
        updateNotes();
    }

    $('profiles').onclick = languageMenu;
    $('profiles').setAttribute('aria-label', 'Языки перевода');
    $('settings').onclick = options;
    icon($('settings'), 'menu', 'Меню Pontix');
    $('profiles').before(icon(button('', paste, '', 'paste-text'), 'paste', 'Вставить текст'));
    $('home').onclick = () => {
        close();
        home();
    };
    document.querySelector('footer').remove();
    $('toolbar').hidden = true;
    document.addEventListener('pointerdown', (e) => {
        const info = controls.querySelector('.info-button');
        if (info && !controls.contains(e.target) && info.getAttribute('aria-expanded') === 'true')
            info.click();
        if (!menu.contains(e.target) && !e.target.closest('header')) close();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const info = controls.querySelector('.info-button[aria-expanded="true"]');
            if (info) info.click();
            else if (!menu.hidden) close();
            else if (parentPhrase && !$('reading').hidden) toPhrase();
            else home();
        }
    });
    // A login or logout in another window also ends this panel's grants.
    chrome.storage.onChanged.addListener(async (changes, area) => {
        if (area !== 'local' || busy || !changes.pontix2000nlConnectSession) return;
        const change = changes.pontix2000nlConnectSession;
        if (change.oldValue?.user?.id === change.newValue?.user?.id) return;
        grants.clear();
        resetViews();
        pendingSave = false;
        permitted = false;
        busy = true;
        revision++;
        home();
        display();
        const status = await command('get2000nlSession');
        Object.assign(session, { user: null, connected: false }, status?.session);
        busy = false;
        display();
    });
    summary();
    await observePanelSelections(
        chrome,
        (s) => {
            resetViews();
            selection = s;
            pendingSave = false;
            if (s.explicitExcerpt || (s.selectedText && !busy)) home();
            display();
            if (!$('reading').hidden) document.querySelector('main').scrollTop = 0;
        },
        (tabId, restore, current) => {
            const rev = revision;
            if (!selection.selectedText)
                checkReaderPage(chrome, tabId, restore, () => current() && rev === revision, $('empty'));
        },
    );
}
