import { observeLog } from './readingLog.js';
import { msg, textNode, write, attribute, uiLocale, setLocale, refreshLocale } from './readingLocale.js';
import { openBilling, premiumOffer, accessProblem } from './readingPremium.js';
import { attachDiscussion } from './readingDiscussion.js';
import { openManual } from './readingManual.js';
import { checkReaderPage, tabTranslations } from './readingConnection.js';
import { renderPreferences } from './readingPreferences.js';
import { icon, editLanguages, pasteText } from './readingControls.js';
import { button, el, languages } from './readerSettings.js';
import { watchFragments, fragmentSource } from './readingFragment.js';
import { renderPhrase, syncNotes } from './phrasePanel.js';
import {
    phraseInput,
    selectionLanguage,
    accessScope,
    translateForReader,
    loadAligned,
    maxReaderTargets,
    readingLanguages,
    sentenceSelection,
    wordCount, legacyAlignmentLimit,
} from './readingAccess.js';
import { chooseMeaning, draftAccessNotice } from './readingLibrary.js';
import { rememberForm, clearForms, showLibrary, showRecord } from './readingHistory.js';
import {
    showTranslationProgress,
    offerExpression,
    paintSource,
    decorateResults,
    clauseSelection,
    markSelection,
} from './readingPresentation.js';

const $ = (id) => document.getElementById(id);
// A second format cannot resolve a delayed or failed provider request.
function translationProblem(reply) {
    if (reply.error === 'reader_alignment_limit') return msg('Лимит подсветки изменился. Выберите текст заново.');
    if (reply.status === 429) return msg('Слишком много запросов. Попробуйте позже.');
    if (reply.status === 504 || ['timeout', 'provider_timeout'].includes(reply.error)) return msg('Не дождались перевода. Попробуйте ещё раз.');
    if (['provider_response_error', 'provider_empty_response', 'invalid_alignment'].includes(reply.error))
        return msg('Не удалось разобрать ответ ИИ. Попробуйте перевести ещё раз.');
    if ([502, 503].includes(reply.status)) return msg('Сервис перевода временно недоступен. Попробуйте позже.');
    if (reply.error === 'network') return msg('Не удалось получить перевод. Проверьте соединение.');
    if (reply.result?.status === 'pending') return msg('Перевод ещё готовится.');
    return null;
}

export async function startReading({ command, reader, session, open, home, state, theme, toast }) {
    document.body.classList.add('reading-home');
    const log = observeLog(reader);
    const account = () => (session.connected ? session.user?.id : null);
    let access = { success: false };
    let accessGeneration = 0;
    const useAI = () => !!account() && access.success && access.result.contextTranslation === 'allowed';
    const alignmentLimit = () => access.result?.alignmentWordLimit ?? legacyAlignmentLimit;
    const grants = new Set();
    const informed = new Set();
    const tabs = tabTranslations();
    let pageSelection, restoredLookup;
    let clauseParent, lexical, viewTerm, lookupSlot, pastedOver, manual, returningArticle;
    function endManual() {
        if (!manual) return;
        manual.close();
        manual = undefined;
        details.replaceChildren();
        lexical = undefined;
        showSource(selection.languageCode);
        present();
        if ($('manual-lookup')) $('manual-lookup').hidden = false;
    }
    const pasteHost = el('div');
    pasteHost.hidden = true;
    $('reading').prepend(pasteHost);
    function closePaste() {
        pasteHost.hidden = true;
        $('paste-text').hidden = !selection.selectedText;
        pasteHost.replaceChildren();
        $('active').hidden = !selection.selectedText;
        $('empty').hidden = !!selection.selectedText;
    }
    function clearAccountViews() {
        accessGeneration++;
        access = { success: false };
        tabs.clear();
        grants.clear();
        chats.clear();
        informed.clear();
        clearForms();
        endManual();
        pastedOver = undefined;
        closePaste();
    }

    let chats = new Map();
    let parentPhrase,
        alternate,
        expanded = false,
        plainResults,
        plainMode;
    function resetViews() {
        if (expanded) selection = alternate.selection;
        if (parentPhrase) selection = parentPhrase.selection;
        if (clauseParent) selection = clauseParent.selection;
        clauseParent = undefined;
        parentPhrase = undefined;
        expanded = false;
        alternate = undefined;
    }
    const preferences = (await chrome.storage.local.get('readingHome')).readingHome || {};
    setLocale(preferences.locale);
    state.theme = ['dark', 'light'].includes(preferences.theme) ? preferences.theme : 'system';
    theme();
    let { targets, favorites } = readingLanguages(preferences, languages);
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
    function updateIntent() {
        if (!useAI() || pendingSave) return;
        for (const [id, source] of [['run', $('selection').lang], ['translate-paste', $('paste-source')?.value]]) {
            const submit = $(id);
            if (submit)
                write(submit, targets.length === 1 && targets[0] === source ? msg('Объяснить') : msg('Перевести'));
        }
    }
    function showSource(code) {
        paintSource(originLabel, code, lexical, viewTerm);
        $('selection').lang = code && code !== 'auto' ? code : '';
        updateIntent();
    }
    function present() {
        const target = targets[0], ownerId = account(), rev = revision;
        const row = panel.querySelector('.translation[data-target="' + target + '"]');
        if (row && useAI() && aligned && child === undefined && selection.sentence &&
            selection.sentence !== selection.selectedText && aligned.source !== target &&
            !/\s/u.test(selection.selectedText) && !row.querySelector('.reader-source')) {
            const source = el('div', selection.sentence, 'reader-source');
            source.lang = aligned.source;
            source.dir = 'auto';
            markSelection(source, selection);
            if (source.querySelector('mark')) row.append(source);
        }
        decorateResults(
            panel, targets, lexical, plainResults, useAI() && $('selection').lang, viewTerm,
            child === undefined ? aligned?.translations : undefined,
        );
        for (const chat of panel.querySelectorAll('.reader-chat'))
            if (chat.dataset.target !== target || !row) chat.remove();
        if (useAI() && access.result.readerDiscussion === 'allowed' && permitted && (aligned?.discussion || plainResults.get(target)?.result?.discussion)) {
            attachDiscussion({
                row, host: panel, chats, selection, child, ownerId, reader,
                current: () => permitted && account() === ownerId && rev === revision && targets[0] === target,
                explanation: row?.querySelector('.reading-note')?.textContent,
            });
        }
        if (selection.sourceBinding && account())
            offerExpression(panel, selection.selectedText, closeFragment.expression);
    }
    function readingRecord(record) {
        closeFragment();
        showRecord({ open, reader, ownerId: account(), target: targets[0], home, record }).catch(() =>
            toast(msg('Не удалось открыть запись.'), true),
        );
    }
    const limitNote = el('small', '', 'alignment-limit');
    limitNote.hidden = true;
    panel.after(limitNote, actions);
    details.before($('questions'));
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
        if (manual && manual.target !== targets[0]) endManual();
        summary();
        updateIntent();
        chrome.storage.local
            .set({ readingHome: { targets, favorites, theme: state.theme, locale: uiLocale() } })
            .catch(() => toast(msg('Не удалось запомнить настройки.'), true));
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
        const title = el('small');
        title.setAttribute('aria-live', 'polite');
        menu.append(title);
        const controls = new Map();
        const order = () => [...targets, ...favorites.filter((c) => !targets.includes(c))];
        function refresh() {
            const full = targets.length >= maxReaderTargets;
            write(title, full && favorites.length > targets.length
                ? msg('Выбрано 4 языка. Чтобы выбрать другой, снимите одну отметку.')
                : msg('Языки перевода'));
            let anchor = title;
            for (const code of order()) {
                const { row, check, first, move } = controls.get(code);
                if (anchor.nextElementSibling !== row) anchor.after(row);
                anchor = row;
                check.disabled = check.checked ? targets.length === 1 : full;
                first.hidden = code !== targets[0];
                move.hidden = targets.indexOf(code) <= 0;
            }
        }
        for (const code of order()) {
            const row = el('div', '', 'reading-language'),
                label = el('label'),
                check = el('input');
            check.type = 'checkbox';
            check.value = code;
            check.checked = targets.includes(code);
            check.onchange = () => {
                targets = check.checked ? [...targets, code] : targets.filter((c) => c !== code);
                refresh();
                if (!check.disabled) check.focus({ preventScroll: true });
                persist();
                if (permitted && !$('reading').hidden && pasteHost.hidden) {
                    if (!selection.manual) details.replaceChildren();
                    renderTranslations();
                }
            };
            const first = el('small', msg('Первым'));
            const move = button('↑', () => {
                targets = [code, ...targets.filter((c) => c !== code)];
                if (permitted && !$('reading').hidden && pasteHost.hidden) {
                    if (!selection.manual) details.replaceChildren();
                    renderTranslations();
                }
                refresh();
                check.focus({ preventScroll: true });
                menu.scrollTop = 0;
                persist();
            });
            attribute(move, 'aria-label', msg('Показать первым — {0}', msg(languages[code])));
            controls.set(code, { row, check, first, move });
            label.append(check, textNode(msg(languages[code])));
            row.append(label, first, move);
            menu.append(row);
        }
        refresh();
        menu.append(button(msg('Настроить список'), manageLanguages, 'manage-languages'));
    }
    function manageLanguages() {
        const fromSettings = menu.dataset.name === 'settings';
        close();
        const page = open(msg('Языки перевода'), () => {
            home();
            if (fromSettings) options();
            else languageMenu();
            menu.querySelector('#my-languages,.manage-languages')?.focus({ preventScroll: true });
        });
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
    function paste(event, edit = false) {
        endManual();
        close();
        closeFragment();
        if ($('paste-input')) {
            if ($('reading').hidden) home();
            return $('paste-input').retryPaste();
        }
        home();
        $('active').hidden = true;
        $('empty').hidden = true;
        pasteHost.hidden = false;
        $('paste-text').hidden = false;
        pasteText(
            pasteHost,
            (text, languageCode) => {
                pendingSave = false;
                if (!selection.manual)
                    pastedOver = { ...snapshot(), alternate, expanded, parentPhrase, clauseParent };
                resetViews();
                selection = { manual: true, selectedText: text, languageCode, plainOnly: true };
                closePaste();
                display({ permitted: true });
            },
            {
                connected: useAI(),
                updateIntent,
                cancel: () => {
                    closePaste();
                    $('paste-text').focus({ preventScroll: true });
                },
                ...(edit && { initialText: selection.selectedText, initialLanguage: selection.languageCode }),
            },
        );
    }
    function returnFromPaste() {
        const previous = pastedOver;
        pastedOver = undefined;
        selection = previous?.selection || {};
        parentPhrase = previous?.parentPhrase;
        clauseParent = previous?.clauseParent;
        alternate = previous?.alternate;
        expanded = previous?.expanded || false;
        display(previous);
    }
    function signInPage(save) {
        close();
        const page = open(save ? msg('Сохранить в 2000nl') : msg('Войти в 2000nl'));
        page.append(
            el(
                'p',
                save
                    ? msg('Войдите, чтобы сохранить это значение в личной коллекции. После входа вы сможете выбрать его.')
                    : msg('С Premium ИИ переводит слово с учётом предложения и объясняет его значение.'),
            ),
            button(msg('Войти в 2000nl'), () => auth(save), 'primary', 'connect-sign-in'),
        );
    }
    async function auth(save = false) {
        if (busy) return;
        resetViews();
        const prev = selection,
            leaving = !!session.connected;
        busy = true;
        permitted = false;
        clearAccountViews();
        close();
        revision++;
        home();
        controls.replaceChildren();
        actions.replaceChildren();
        panel.replaceChildren(el('p', msg('Подождите…'), 'muted'));
        details.replaceChildren();
        const response = await command(leaving ? 'disconnect2000nl' : 'connect2000nl');
        const status = await command('get2000nlSession');
        Object.assign(session, { user: null, connected: false }, status?.session);
        await readAccess();
        busy = false;
        pendingSave = !!(save && prev === selection && session.connected);
        display();
        if (!response.success) toast(leaving ? msg('Проверьте подключение аккаунта.') : msg('Вход не завершён.'), true);
    }
    function library() {
        close();
        if (!account()) return signInPage(false);
        showLibrary({ open, reader, ownerId: account(), target: targets[0], home }).catch(() =>
            toast(msg('Не удалось открыть список.'), true),
        );
    }
    function options() {
        if (!popup('settings')) return;
        renderPreferences(menu, {
            log, alignmentWordLimit: useAI() ? alignmentLimit() : null,
            favorites, connected: !!account(), user: session.user, manifest: chrome.runtime.getManifest(),
            state, manageLanguages, close, access, retry: refreshAccess, openBilling,
            changeTheme(value) {
                state.theme = value;
                theme();
                persist();
            },
            changeLocale(code) {
                setLocale(code);
                persist();
            },
            signIn: () => signInPage(false),
            signOut() {
                close();
                const page = open(msg('Выйти из 2000nl?'));
                page.append(
                    el('p', msg('Слова останутся в аккаунте. После выхода будет доступен обычный перевод.')),
                    button(msg('Выйти'), () => auth(), 'primary', 'disconnect'),
                );
            },
        });
    }
    function snapshot() {
        // Retain a completed article when the reader moves from a phrase to
        // a word or the full sentence and back. Never revive pending writes.
        const article =
            !selection.manual &&
            lookupSlot?.isConnected &&
            lookupSlot.querySelector('.sense-article,.sense-option,.sense-box .sense-name') &&
            !lookupSlot.querySelector('[aria-busy="true"],button:disabled,.sense-retry')
                ? { slot: lookupSlot, lexical, term: viewTerm, owner: account() }
                : undefined;
        return { selection, permitted, aligned, child, plainMode, plainResults, article, chats };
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
                    selection = {
                        ...input,
                        selectedText: match[0],
                        readingOffset: phraseInput(input).start + match.index,
                        plainOnly: true,
                        languageCode: $('selection').lang || input.languageCode,
                        sentence: input.sentence || input.selectedText,
                    };
                    display({ permitted: true });
                    $('back-phrase')?.focus({ preventScroll: true });
                },
                'word aligned-word',
            );
            word.dataset.offset = String(match.index);
            attribute(word, 'title', msg('Перевести слово'));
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
        const next = alternate || {
            selection: sentenceSelection(selection, aligned?.source || $('selection').lang, alignmentLimit()),
            permitted: true,
        };
        alternate = previous;
        expanded = !expanded;
        selection = next.selection;
        display(next);
        $('sentence-toggle')?.focus({ preventScroll: true });
    }

    function changeClause(next) {
        if (next) {
            clauseParent = snapshot();
            selection = next;
            display({ permitted: true });
        } else {
            const previous = clauseParent;
            clauseParent = undefined;
            selection = previous.selection;
            display(previous);
        }
    }

    function display(view) {
        endManual();
        returningArticle = view?.article;
        restoredLookup = view?.restoredLookup;
        closePaste();
        lexical = undefined;
        lookupSlot = undefined;
        viewTerm = selection.selectedText;
        $('sentence').hidden = true;
        $('selection').hidden = false;
        $('selection').classList.remove('clause-original');
        $('selection').removeAttribute('lang');

        closeFragment();
        controls.replaceChildren();
        chats = view?.chats || new Map();
        aligned = view?.aligned;
        child = view?.child;
        limitNote.hidden = true;
        const overLimit = useAI() && wordCount(selection.selectedText || '') > alignmentLimit();
        plainMode = view?.plainMode || selection.plainOnly || overLimit;
        plainResults = view?.plainResults || new Map();
        document.body.dataset.connected = String(!!account());
        const rev = ++revision;
        document.querySelector('.reader-offer')?.remove();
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
        $('recent').hidden = !account();
        $('paste-text').hidden = !text;
        $('empty').hidden = !!text;
        $('active').hidden = !text;
        if (!text) {
            $('empty').append(
                el('h2', selection.error ? msg('Выделите до 2 000 знаков') : msg('Выделите слово или фразу')),
                button(msg('Вставить текст'), paste, 'soft', 'empty-paste'),
            );
            return;
        }
        originLabel.textContent = '';
        detected = selection.languageCode
            ? Promise.resolve(selection.languageCode)
            : selectionLanguage(selection, (text) => chrome.i18n.detectLanguage(text));
        detected.then((code) => {
            if (rev !== revision) return;
            showSource(lexical?.languageCode || aligned?.source || code);
            if (permitted) present();
        });
        $('selection').textContent = text;
        $('selection').classList.toggle('long', text.length > 55);
        if (busy) return;
        const scope = accessScope(selection, session, useAI());
        const connected = !!session.connected;
        if (connected && !account()) {
            actions.append(el('p', msg('Подключите аккаунт заново.')));
            return;
        }
        const run = () => {
            if (rev !== revision || busy) return;
            if (permitted) return;
            permitted = true;
            if (connected && scope) informed.add(scope.key);
            actions.replaceChildren();

            pendingSave = false;
            renderTranslations();
            if (!useAI() && !document.querySelector('.reader-offer')) panel.after(offer());
            if (clause)
                $('questions').append(
                    button(
                        msg('Перевести фразу «{0}»', clause.selectedText),
                        () => changeClause(clause),
                        'clause-link',
                        'expand-clause',
                    ),
                );
            if (selection.manual && connected && text.split(/\s+/u).length <= 25) {
                const lookup = button(
                    msg('Найти в словаре 2000nl'),
                    () => {
                        if (!permitted || rev !== revision || !account() || lookup.hidden) return;
                        manual = openManual({
                            ownerId: account(),
                            languageCode: selection.languageCode,
                            target: targets[0],
                            text,
                        });
                        manual.target = targets[0];
                        lookup.hidden = true;
                        choose(text, selection.languageCode, undefined, manual);
                    },
                    'clause-link',
                    'manual-lookup',
                );
                $('questions').append(lookup);
            }
            if (connected || expanded) return;
            if (selection.sourceBinding) {
                const save = button(msg('Сохранить'), () => signInPage(true), 'primary', 'save-meaning');
                actions.append(save);
            }
        };
        if (parentPhrase) {
            controls.append(button(msg('← К фразе'), toPhrase, 'back-phrase', 'back-phrase'));
        } else if (selection.manual) {
            controls.append(
                button(msg('← К чтению'), returnFromPaste, '', 'back-reading'),
                button(msg('Изменить'), () => paste(null, true), '', 'edit-paste'),
            );
        } else if (!pendingSave && (expanded || sentenceSelection(selection))) {
            const clipped = selection.sentence?.length >= 498;
            const label = clipped ? msg('Весь фрагмент ↗') : msg('Всё предложение ↗');
            const toggle = button(expanded ? msg('← К выделению') : label, changeScope, '', 'sentence-toggle');
            attribute(toggle, 'title', expanded
                ? msg('Вернуться к выделению')
                : clipped
                  ? msg('Перевести доступный фрагмент')
                  : msg('Перевести всё предложение'));
            toggle.setAttribute('aria-describedby', 'translation-info');
            controls.append(toggle);
        }
        const clause =
            !parentPhrase && !expanded && !clauseParent && !selection.manual && clauseSelection(selection);
        if (clauseParent && !parentPhrase && !expanded) {
            const original = el('div', selection.originalText, 'clause-original');
            const caption = el('div', msg('Переводим фразу'), 'clause-caption');
            caption.append(button(msg('Только выделение'), () => changeClause(null), '', 'original-only'));
            controls.append(original, caption);
        }
        const note = el('div', '', 'reading-info');
        note.hidden = true;
        note.id = 'translation-info';
        const policy = useAI()
            ? selection.manual
                ? msg('2000nl получает введённый текст без адреса страницы.')
                : msg('2000nl ищет статью в словаре и передаёт ИИ выделение и предложение для перевода. Ответ может сохраняться в аккаунте.')
            : connected && !selection.manual
              ? msg('Google переведёт только выделенный текст. Для поиска значения в словаре 2000nl получит этот текст вместе с предложением.')
              : msg('Google получает только текст, который вы переводите.');
        if (scope && !pendingSave) {
            const auto = button(
                msg('Автоперевод'),
                () => {
                    if (rev !== revision || busy) return;
                    if (grants.has(scope.key)) grants.delete(scope.key);
                    else {
                        grants.add(scope.key);
                        run();
                    }
                    updateNotice();
                },
                'auto-read',
                'follow-site',
            );
            auto.setAttribute('role', 'switch');
            auto.setAttribute('aria-describedby', note.id);
            const explanation = el('p');
            function updateNotice() {
                const enabled = grants.has(scope.key);
                const notice = enabled
                    ? msg('На {0} каждое новое выделение переводится автоматически, пока панель открыта.', scope.host)
                    : msg('Автоперевод выключен. Нажмите «Перевести» или включите автоперевод для {0}.', scope.host);
                auto.setAttribute('aria-checked', String(enabled));
                attribute(auto, 'title', notice);
                write(explanation, notice);
            }
            updateNotice();
            note.append(explanation);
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
        attribute(info, 'aria-label', msg('Как работает перевод'));
        info.setAttribute('aria-controls', note.id);
        info.setAttribute('aria-expanded', 'false');
        controls.append(info, note);
        if (view?.permitted || (!selection.restored && scope && grants.has(scope.key) && !$('reading').hidden)) {
            run();
            return;
        }
        const submit = button(
            pendingSave ? msg('Перевести и выбрать значение') : msg('Перевести'),
            run,
            'primary',
            'run',
        );
        submit.setAttribute('aria-describedby', note.id);
        actions.append(submit);
        if (connected && !selection.manual && !expanded && (!scope || !informed.has(scope.key))) {
            const notice = el(
                'small',
                !useAI() ? policy : selection.sentence && selection.sentence !== text
                    ? msg('2000nl получит выделение и предложение для перевода с ИИ и поиска в словаре.')
                    : msg('2000nl получит выделение для перевода с ИИ и поиска в словаре.'),
                'reading-consent',
            );
            actions.append(notice);
        }
        if (pendingSave)
            actions.append(
                button(
                    msg('Отмена'),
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
    function autoLookup(term, source) {
        if (!account() || !selection.sourceBinding || (expanded && child === undefined) || !term) return;
        if (lookupSlot?.isConnected && viewTerm === term && lookupSlot.dataset.target === targets[0]) return;
        viewTerm = term;
        const skipLookup = restoredLookup === term;
        restoredLookup = undefined;
        const stored = returningArticle;
        returningArticle = undefined;
        if (
            stored &&
            stored.owner === account() &&
            stored.term === term &&
            stored.slot.dataset.target === targets[0]
        ) {
            lexical = stored.lexical;
            lookupSlot = stored.slot;
            details.replaceChildren(lookupSlot);
            refreshLocale(lookupSlot);
            showSource(lexical?.languageCode || source);
            present();
            return;
        }
        lexical = undefined;
        showSource(source);
        present();
        if (skipLookup) {
            // Never replay an unfinished dictionary request on tab activation.
            lookupSlot = el('div');
            lookupSlot.dataset.target = targets[0];
            lookupSlot.append(button(msg('Найти в словаре 2000nl'), () => choose(term, source), 'soft'));
            details.replaceChildren(lookupSlot);
            return;
        }
        choose(term, source);
    }
    async function choose(term, source, fragment, manualView) {
        const rev = revision,
            id = account(),
            slot = fragment?.slot || el('div');
        if (!permitted || !id || (!selection.sourceBinding && !manualView)) return;
        const target = targets[0];
        if (!fragment) {
            slot.dataset.target = target;
            lookupSlot = slot;
            details.replaceChildren(slot);
        }
        const current = () =>
            (rev === revision || (!fragment && !manualView && lookupSlot === slot)) &&
            slot.isConnected &&
            account() === id &&
            targets[0] === target &&
            (!manualView || manualView === manual);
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
            selection: manualView
                ? { manual: true, selectedText: term, sourceBinding: { manual: true } }
                : { ...selection, selectedText: term, sentence: context },
            host: slot,
            ownerId: id,
            accountEmail: session.user?.email,
            reader: manualView?.reader || reader,
            draftAccess: () => access.result?.contextTranslation,
            onDraftDenied(reply) {
                if (accessDenied(reply) && reply.error === 'premium_required') {
                    panel.after(offer());
                    toast(msg('Для подготовки статьи с ИИ нужен 2000nl Premium.'));
                }
            },
            languageCode,
            target,
            current,
            onInfo: fragment
                ? undefined
                : (info) => {
                      if (!current()) return;
                      lexical = info;
                      showSource(info.languageCode || languageCode);
                      present();
                  },
            onSaved: ({ entryId, languageCode }) =>
                rememberForm({ ownerId: id, entryId, languageCode, form: term, manual: !!manualView }),
            onRecord: readingRecord,
        });
    }
    let detected;
    // Check access without sending text. A different recipient always invalidates
    // earlier consent, including open subviews and the automatic site grant.
    async function readAccess() {
        const ownerId = account();
        if (!ownerId) return false;
        const request = ++accessGeneration;
        const reply = await reader('readerAccess', { ownerId });
        if (request !== accessGeneration || ownerId !== account()) return false;
        if (expired(reply)) return false;
        access = reply;
        return true;
    }
    function offer() {
        return premiumOffer({ connected: !!account(), access, signIn: () => signInPage(false), retry: refreshAccess });
    }
    function resetRecipient() {
        permitted = false;
        tabs.clear();
        grants.clear();
        informed.clear();
        pastedOver = undefined;
        resetViews();
        display();
    }
    async function refreshAccess() {
        if (busy || !account()) return;
        const previous = access;
        const wasAI = useAI();
        const previousLimit = alignmentLimit();
        if (!(await readAccess())) return;
        const wasSettings = !menu.hidden && menu.dataset.name === 'settings';
        const changed = previousLimit !== alignmentLimit() || previous.result?.contextTranslation !== access.result?.contextTranslation ||
            previous.result?.commercialEnabled !== access.result?.commercialEnabled || previous.status !== access.status;
        if (wasAI && useAI() && previousLimit !== alignmentLimit()) {
            tabs.clear();
            resetViews();
            selection = { ...selection, restored: true };
            display();
        } else if (wasAI !== useAI()) {
            resetRecipient();
        } else if (changed && !useAI()) {
            document.querySelector('.reader-offer')?.replaceWith(offer());
            for (const note of document.querySelectorAll('.sense-draft-access'))
                write(note, draftAccessNotice(access.result?.contextTranslation));
        } else if (!access.success) {
            toast(accessProblem(access), true);
        }
        if (changed && wasSettings) {
            close();
            options();
        }
    }
    function accessDenied(reply) {
        if (expired(reply)) return true;
        if (reply.status !== 403 && reply.error !== 'access_unavailable') return false;
        accessGeneration++;
        access = reply.error === 'premium_required'
            ? { success: true, result: { commercialEnabled: true, contextTranslation: 'premium_required' } }
            : reply;
        resetRecipient();
        if (!access.success) toast(accessProblem(reply), true);
        return true;
    }
    function expired(reply) {
        if (
            reply.status !== 401 &&
            !['missing_2000nl_session', 'invalid_grant', '2000nl_session_changed'].includes(reply.error)
        )
            return false;
        clearAccountViews();
        resetViews();
        permitted = false;
        revision++;
        aligned = child = undefined;
        $('selection').textContent = selection.selectedText;
        controls.replaceChildren();
        panel.replaceChildren(el('p', msg('Войдите в 2000nl заново.')));
        details.replaceChildren();
        close();
        document.body.dataset.connected = 'false';
        session.connected = false;
        session.user = null;
        document.querySelector('.reader-offer')?.remove();
        actions.replaceChildren(button(msg('Войти в 2000nl'), () => signInPage(false), 'soft'));
        return true;
    }
    async function alignedView(ownerId) {
        const rev = revision,
            attempt = ++loadId,
            input = selection;
        const current = () => rev === revision && attempt === loadId && account() === ownerId && permitted;
        const missing = targets.filter((t) => !aligned?.translations.some((r) => r.target === t));
        if (missing.length) {
            const finish = showTranslationProgress(panel);
            $('selection').textContent = input.selectedText;
            details.replaceChildren();
            actions.replaceChildren();
            const reply = await loadAligned({ reader, selection: input, ownerId, targets: missing, current }).finally(finish);
            if (!reply || !current() || accessDenied(reply)) return;
            if (reply.error === 'reader_alignment_limit') {
                await refreshAccess();
                if (!current()) return;
            }
            if (reply.success && reply.result.translatedText) {
                plainResults.set(reply.result.target, reply);
                renderTranslations(true);
                return;
            }
            if (
                !reply.success ||
                reply.result.status === 'pending' ||
                (aligned && aligned.source !== reply.result.source)
            ) {
                const problem = translationProblem(reply);
                panel.replaceChildren(
                    el('p', problem || msg('Не удалось разобрать выделение.'), 'muted'),
                    button(msg('Повторить'), () => alignedView(ownerId), 'soft'),
                );
                if (!problem)
                    panel.append(
                        button(
                            msg('Перевод без разбора в 2000nl'),
                            () => {
                                loadId++;
                                aligned = child = undefined;
                                panel.replaceChildren();
                                renderTranslations(true);
                            },
                            'muted',
                        ),
                    );
                return;
            }
            if (!aligned) aligned = reply.result;
            else {
                aligned.discussion = aligned.discussion && reply.result.discussion;
                aligned.translations.push(...reply.result.translations);
            }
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
                $('selection').classList.toggle('long', term.length > 55);
                viewTerm = term;
                lexical = undefined;
                showSource(source);
                if (expanded && id === undefined) markSelection($('selection'), alternate.selection);
                present();
                autoLookup(term, source);
            },
        });
    }
    function renderTranslations(plain = false) {
        closeFragment();
        if (plain) plainMode = true;
        if (useAI() && !plainMode) return alignedView(account());
        if (panel.dataset.revision !== String(revision)) {
            panel.dataset.revision = String(revision);
            if (account()) plainWords(selection);
            if (expanded) markSelection($('selection'), alternate.selection);
        }
        const rev = revision,
            id = account(),
            input = selection;
        for (const node of [...panel.children]) if (!targets.includes(node.dataset.target)) node.remove();
        const updateNotes = () => {
            syncNotes(panel, targets, (code) => plainResults.get(code)?.result?.translatorComment);
            present();
            const chat = panel.querySelector('.reader-chat');
            if (chat && chat !== panel.lastElementChild) panel.append(chat);
            if (id && (!useAI() || panel.querySelector('.translated'))) {
                detected.then((code) => {
                    if (rev === revision && permitted && account() === id)
                        autoLookup(input.selectedText, code);
                });
            }
        };
        for (const target of targets) {
            const existing = [...panel.children].find((el) => el.matches('.translation') && el.dataset.target === target);
            if (existing) {
                panel.append(existing);
                continue;
            }
            const row = el('section', '', 'translation'),
                body = el('div');
            row.dataset.target = target;
            if (!useAI()) row.dataset.provider = 'google';
            row.append(el('span', target.toUpperCase(), 'tag'), body);
            panel.append(row);
            const current = () => rev === revision && row.isConnected && account() === id && permitted;
            async function load() {
                const finish = showTranslationProgress(body);
                return request().finally(finish);
            }
            async function request() {
                const languageCode = await detected;
                if (!current()) return;

                row.dataset.source = languageCode;
                const reply =
                    plainResults.get(target) ||
                    (await translateForReader({
                        reader,
                        selection: input,
                        languageCode,
                        ownerId: useAI() ? id : null,
                        target,
                        current,
                    }));
                if (!current() || !reply) return;
                if (!reply.success || !reply.result?.translatedText) {
                    if (useAI() && accessDenied(reply)) return;
                    body.replaceChildren(
                        el(
                            'p',
                            translationProblem(reply) || msg('Перевод недоступен.'),
                            'muted',
                        ),
                        button(msg('Повторить'), load, 'soft'),
                    );
                    return;
                }
                plainResults.set(target, reply);
                const translated = el('div', reply.result.translatedText, 'translated');
                translated.lang = target;
                translated.dir = 'auto';
                body.replaceChildren(translated);
                if (useAI() && wordCount(input.selectedText) > alignmentLimit()) {
                    write(limitNote, msg('Подсветка доступна для фрагментов до {0} слов', alignmentLimit()));
                    limitNote.hidden = false;
                }
                updateNotes();
            }
            load();
        }
        updateNotes();
    }

    $('profiles').onclick = languageMenu;
    attribute($('profiles'), 'aria-label', msg('Языки перевода'));
    $('settings').onclick = () => {
        options();
        if (!menu.hidden) refreshAccess();
    };
    icon($('settings'), 'settings', msg('Настройки'));
    attribute($('home'), 'aria-label', msg('К чтению'));
    document.querySelector('footer').remove();
    const saved = icon(button('', library, '', 'recent'), 'saved', msg('Сохранённое'));
    saved.hidden = !account();
    $('settings').before(saved);
    const clipboard = icon(button('', paste, '', 'paste-text'), 'paste', msg('Вставить текст'));
    clipboard.hidden = true;
    $('profiles').before(clipboard);
    $('home').onclick = () => {
        closePaste();
        close();
        home();
    };
    $('toolbar').hidden = true;
    document.addEventListener('pointerdown', (e) => {
        const help = document.querySelector('.offer-heading [aria-expanded=true]');
        if (help && !help.closest('.reader-offer').contains(e.target)) help.click();
        const info = controls.querySelector('.info-button');
        if (info && !controls.contains(e.target) && info.getAttribute('aria-expanded') === 'true')
            info.click();
        if (!menu.contains(e.target) && !e.target.closest('header')) close();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const info = controls.querySelector('.info-button[aria-expanded="true"]');
            const help = document.querySelector('.offer-heading [aria-expanded=true]');
            if (help) { help.click(); help.focus(); }
            else if (info) info.click();
            else if (!menu.hidden) close();
            else if ($('history-back')) $('history-back').click();
            else if (!pasteHost.hidden) $('cancel-paste')?.click();
            else if (parentPhrase && !$('reading').hidden) toPhrase();
            else if (selection.manual && !$('reading').hidden) returnFromPaste();
            else home();
        }
    });
    // A login or logout in another window also ends this panel's grants.
    chrome.storage.onChanged.addListener(async (changes, area) => {
        if (area !== 'local' || busy || !changes.pontix2000nlConnectSession) return;
        const change = changes.pontix2000nlConnectSession;
        if (change.oldValue?.user?.id === change.newValue?.user?.id) return;
        clearAccountViews();
        resetViews();
        pendingSave = false;
        permitted = false;
        busy = true;
        revision++;
        home();
        display();
        const status = await command('get2000nlSession');
        Object.assign(session, { user: null, connected: false }, status?.session);
        await readAccess();
        busy = false;
        display();
    });
    await readAccess();
    // Returning from billing can activate a tab without focusing the panel.
    chrome.tabs.onActivated.addListener(refreshAccess);
    window.addEventListener('focus', refreshAccess);
    summary();
    await observePanelSelections(
        chrome,
        (s) => {
            pastedOver = undefined;
            resetViews();
            pageSelection = s;
            const saved = tabs.take(s, accessScope(s, session, useAI()), targets);
            selection = s;
            if (saved) {
                ({ alternate, expanded, parentPhrase, clauseParent } = saved);
                if (expanded || parentPhrase || clauseParent)
                    selection = { ...saved.selection, sourceBinding: s.sourceBinding };
            }
            pendingSave = false;
            if (s.explicitExcerpt || (s.selectedText && !busy)) home();
            display(saved);
            if (!$('reading').hidden) document.querySelector('main').scrollTop = 0;
        },
        (tabId, restore, current) => {
            const rev = revision;
            if (!selection.selectedText)
                checkReaderPage(chrome, tabId, restore, () => current() && rev === revision, $('empty'));
        },
        {
            forget: tabs.forget,
            leave(tabId) {
                if (busy || !permitted || selection.manual || pageSelection?.tabId !== tabId) return;
                tabs.save(pageSelection, accessScope(pageSelection, session, useAI()), targets, {
                    ...snapshot(), alternate, expanded, parentPhrase, clauseParent, restoredLookup: viewTerm,
                });
            },
        },
    );
}
