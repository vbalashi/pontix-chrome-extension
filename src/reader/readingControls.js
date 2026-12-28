import { msg, textNode, write, attribute } from './readingLocale.js';
import { button, el, languages, select } from './readerSettings.js';

const paths = {
    light: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z',
    system: 'M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM12 17v3m-4 0h8',
    dark: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
    paste: 'M9 5H6q-2 0-2 2v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 3h6v4H9ZM9 12h6m-6 4h4',
    saved: 'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z',
    settings: 'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
};
export function icon(control, name, label) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', paths[name]);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.append(path);
    attribute(control, 'title', label);
    attribute(control, 'aria-label', label);
    control.replaceChildren(svg);
    return control;
}

export function themePicker(state, change) {
    const row = el('div', '', 'theme-picker');
    row.setAttribute('role', 'group');
    attribute(row, 'aria-label', msg('Тема'));
    row.append(el('span', msg('Тема')));
    const refresh = () => {
        for (const b of row.querySelectorAll('button'))
            b.setAttribute('aria-pressed', String(b.value === state.theme));
    };
    for (const [value, label] of [
        ['light', msg('Дневная')],
        ['system', msg('Системная')],
        ['dark', msg('Ночная')],
    ]) {
        const b = icon(
            button('', () => {
                change(value);
                refresh();
            }),
            value,
            label,
        );
        b.value = value;
        row.append(b);
    }
    refresh();
    return row;
}

export function editLanguages(page, favorites, change) {
    page.append(el('p', msg('Эти языки появятся в меню перевода.'), 'muted'));
    const list = el('div', '', 'favorite-languages');
    const selected = new Set(favorites);
    const refresh = () => {
        for (const item of list.querySelectorAll('input'))
            item.disabled = selected.size === 1 && item.checked;
    };
    for (const code of [...favorites, ...Object.keys(languages).filter((c) => !selected.has(c))]) {
        const item = el('input'),
            row = el('label');
        item.type = 'checkbox';
        item.value = code;
        item.checked = selected.has(code);
        item.onchange = () => {
            if (item.checked) selected.add(code);
            else selected.delete(code);
            refresh();
            change([...selected]);
        };
        row.append(item, textNode(msg(languages[code])));
        list.append(row);
    }
    refresh();
    page.append(list);
}

// Some short inputs score 100% in Chrome even when isReliable is false.
// Translate only after the user can see and correct the proposed language.
async function pasteLanguage(text) {
    const words = text.match(/[\p{L}\p{M}]+/gu) || [];
    if (!words.length || (words.length === 1 && words[0].length <= 4)) return null;
    try {
        const { languages: results, isReliable } = await chrome.i18n.detectLanguage(text);
        const best = results[0];
        const code = best?.language?.toLowerCase().split('-')[0];
        if (!code || code === 'und' || !/^[a-z]{2,3}$/.test(code) || !(best.percentage >= 70)) return null;
        if (!isReliable && (words.length < 2 || best.percentage < 95 || !languages[code])) return null;
        return { code, tentative: !isReliable };
    } catch {
        return null;
    }
}

export async function pasteText(page, translate, { connected, cancel, initialText, initialLanguage, updateIntent } = {}) {
    const form = el('div', '', 'paste-editor');
    const area = el('textarea');
    area.id = 'paste-input';
    attribute(area, 'placeholder', msg('Введите текст'));
    attribute(area, 'aria-label', msg('Текст для перевода'));
    area.setAttribute('aria-describedby', 'paste-hint');
    area.dir = 'auto';
    area.rows = 3;
    area.spellcheck = false;
    area.autocomplete = 'off';
    const hint = el('small', '', 'muted');
    hint.id = 'paste-hint';
    hint.setAttribute('role', 'status');
    const source = select({ '': msg('Уточните язык'), ...languages }, '', msg('Язык оригинала'));
    source.id = 'paste-source';
    const question = el('div', msg('На каком языке этот текст?'), 'paste-question');
    question.id = 'paste-question';
    question.setAttribute('role', 'status');
    const notice = el(
        'div',
        connected
            ? msg('2000nl передаст ИИ только введённый текст. Ответ может сохраниться в аккаунте.')
            : msg('Google получит только введённый текст.'),
    );
    notice.className = 'paste-recipient';
    const run = button(
        msg('Перевести'),
        () => {
            if (area.isConnected && !run.disabled) {
                revision++;
                translate(area.value.trim(), source.value);
            }
        },
        '',
        'translate-paste',
    );
    const back = button(
        initialText !== undefined ? msg('← К переводу') : msg('← К чтению'),
        () => {
            revision++;
            cancel?.();
        },
        '',
        'cancel-paste',
    );
    const allow = button(msg('Разрешить доступ и вставить'), () => readClipboard(true), '', 'paste-allow');
    allow.hidden = true;
    form.append(back, el('h2', msg('Текст для перевода')), area, hint, allow, question, source, notice, run);
    page.append(form);

    let revision = 0;
    let edited = initialText !== undefined;
    const current = (id) => revision === id && area.isConnected;
    const sourceCount = source.length;
    const valid = () => {
        const text = area.value.trim();
        return text && text.length <= 2000 && text.split(/\s+/u).length <= 25;
    };
    function refresh(detecting = false) {
        const ready = valid();
        source.hidden = !ready;
        question.hidden = detecting || !ready || !!source.value;
        run.disabled = !ready || !source.value;
        updateIntent?.();
    }
    function setLanguage(code, tentative = false) {
        if (/^[a-z]{2,3}$/.test(code) && code !== 'und') {
            if (!languages[code]) source.add(new Option(code.toUpperCase(), code));
            source.value = code;
            if (tentative) write(source.selectedOptions[0], msg('Вероятно, {0}', msg(languages[code])));
        }
        refresh();
    }
    async function update(language) {
        const id = ++revision;
        const text = area.value.trim();
        allow.hidden = true;
        write(hint, text && !valid() ? msg('Оставьте до 25 слов и 2 000 знаков.') : '');
        source.value = '';
        if (source.length > sourceCount) source.length = sourceCount;
        for (const option of source.options)
            if (option.value && option.text !== languages[option.value])
                write(option, msg(languages[option.value]));
        refresh(true);
        if (!valid()) return;
        if (language) return setLanguage(language);
        const detected = await pasteLanguage(text);
        if (current(id)) setLanguage(detected?.code, detected?.tentative);
    }
    area.oninput = () => {
        edited = true;
        update();
    };
    source.onchange = () => {
        revision++;
        if (languages[source.value]) write(source.selectedOptions[0], msg(languages[source.value]));
        refresh();
    };

    // Optional access is requested only by the explicit retry button after
    // a denied read. Neither the header nor opening the panel requests it.
    function pasteProblem(message, denied = false) {
        if (!edited) {
            area.value = '';
            update();
        }
        write(hint, message);
        allow.hidden =
            !denied || !chrome.runtime.getManifest().optional_permissions?.includes('clipboardRead');
        refresh();
        area.focus();
    }
    async function readClipboard(requestAccess) {
        const id = ++revision;
        area.focus();
        allow.hidden = true;
        run.disabled = true;
        try {
            if (requestAccess) {
                const granted = await chrome.permissions.request({ permissions: ['clipboardRead'] });
                if (!current(id)) return;
                if (!granted) return pasteProblem(msg('Вставьте текст вручную.'));
                area.focus();
            }
            const text = (await navigator.clipboard.readText()).trim();
            if (!current(id)) return;
            if (!text) return pasteProblem(msg('В буфере обмена нет текста.'));
            area.value = text;
            edited = false;
            await update();
        } catch (error) {
            if (!current(id)) return;
            pasteProblem(msg('Вставьте текст вручную.'), !requestAccess && error?.name === 'NotAllowedError');
        }
    }
    area.retryPaste = () => readClipboard(false);
    if (initialText !== undefined) {
        area.value = initialText;
        area.focus();
        return update(initialLanguage);
    }
    refresh();
    return area.retryPaste();
}
