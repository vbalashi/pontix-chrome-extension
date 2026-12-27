import { button, el, languages } from './readerSettings.js';

const paths = {
    light: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z',
    system: 'M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM12 17v3m-4 0h8',
    dark: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
    paste: 'M9 5H6q-2 0-2 2v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 3h6v4H9ZM9 12h6m-6 4h4',
    menu: 'M5 12h.01M12 12h.01M19 12h.01',
};
export function icon(control, name, label) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', paths[name]);
    if (name === 'menu') path.setAttribute('stroke-width', '3.2');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.append(path);
    control.title = label;
    control.setAttribute('aria-label', label);
    control.replaceChildren(svg);
    return control;
}

export function themePicker(state, change) {
    const row = el('div', '', 'theme-picker');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Тема');
    row.append(el('span', 'Тема'));
    const refresh = () => {
        for (const b of row.querySelectorAll('button'))
            b.setAttribute('aria-pressed', String(b.value === state.theme));
    };
    for (const [value, label] of [
        ['light', 'Дневная'],
        ['system', 'Системная'],
        ['dark', 'Ночная'],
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
    page.append(el('p', 'Эти языки появятся в меню перевода.', 'muted'));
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
        row.append(item, document.createTextNode(languages[code]));
        list.append(row);
    }
    refresh();
    page.append(list);
}

// Called only from a paste button. A delayed read must not replace typing,
// a newer selection or a closed sheet. Pasted content never inherits site access.
export async function pasteText(page, translate) {
    const area = el('textarea'),
        error = el('small', '', 'muted');
    area.placeholder = 'Вставьте слово или фразу';
    area.setAttribute('aria-label', area.placeholder);
    area.dir = 'auto';
    area.rows = 5;
    const run = button(
        'Перевести',
        () => {
            if (area.isConnected && !run.disabled) translate(area.value.trim());
        },
        'primary',
        'translate-paste',
    );
    let generation = 0;
    function update() {
        const text = area.value.trim();
        const tooLong = text.length > 2000 || text.split(/\s+/).length > 25;
        error.textContent = tooLong ? 'Для перевода оставьте до 25 слов и 2 000 знаков.' : '';
        run.disabled = !text || tooLong;
    }
    area.oninput = () => {
        generation++;
        update();
    };
    page.append(area, error, run);
    update();
    area.retryPaste = async () => {
        const attempt = ++generation;
        area.focus();
        try {
            const text = (await navigator.clipboard.readText()).trim();
            if (generation !== attempt || !area.isConnected) return;
            if (!text) {
                error.textContent = 'В буфере обмена нет текста.';
                return;
            }
            area.value = text;
            update();
        } catch {
            if (generation === attempt && area.isConnected)
                error.textContent = 'Не удалось прочитать буфер. Вставьте текст в поле вручную.';
        }
    };
    return area.retryPaste();
}
