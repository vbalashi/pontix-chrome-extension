import { msg, write, attribute, uiLocale, refreshLocale } from './readingLocale.js';
import { button, el, languages } from './readerSettings.js';
import { renderArticle } from './readingLibrary.js';

// The selected form belongs to this panel session. Only IDs and dates are
// persisted by the worker, so reopening the panel naturally falls back to the lemma.
const forms = new Map();
const keyOf = ({ ownerId, languageCode, entryId }) => [ownerId, languageCode, entryId].join(':');
export function rememberForm({ ownerId, languageCode, entryId, form, manual }) {
    if (!ownerId || !entryId || !languageCode || !form) return;
    const key = keyOf({ ownerId, languageCode, entryId });
    if (!forms.has(key)) forms.set(key, { form, manual });
    if (forms.size > 100) forms.delete(forms.keys().next().value);
}
export function clearForms() {
    forms.clear();
}

const dateKey = (date) =>
    [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
    ].join('-');
const dayLabel = (date) =>
    date.toLocaleDateString(uiLocale(), {
        day: 'numeric',
        month: 'long',
        ...(date.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }),
    });
const clock = (date) => date.toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' });

async function receipts(ownerId, languageCode) {
    const prefix = 'readerRecent:' + ownerId + ':';
    const local = chrome.storage.local;
    const keys = languageCode
        ? [prefix + languageCode]
        : local.getKeys
          ? (await local.getKeys()).filter((k) => k.startsWith(prefix))
          : Object.keys(languages).map((code) => prefix + code);
    const data = keys.length ? await local.get(keys) : {};
    return keys
        .flatMap((key) =>
            (data[key] || []).map(({ entryId, addedAt }) => ({
                languageCode: key.slice(prefix.length),
                entryId,
                addedAt,
            })),
        )
        .sort((a, b) => b.addedAt - a.addedAt);
}

function returnToReading(home) {
    const main = document.querySelector('main');
    const scroll = main.scrollTop;
    const trigger = document.activeElement;
    return () => {
        home();
        main.scrollTop = scroll;
        const focus = trigger?.checkVisibility?.() ? trigger : document.getElementById('settings');
        focus?.focus({ preventScroll: true });
    };
}

function screen(open, heading, back, fromList) {
    const page = open(heading, back);
    const link = page.querySelector('.back');
    link.id = 'history-back';
    write(link, fromList ? msg('← К сохранённому') : msg('← К чтению'));
    const title = page.querySelector('h2');
    title.className = fromList === undefined ? 'history-heading' : 'history-lemma';
    title.dir = 'auto';
    return page;
}

export async function showRecord({ open, reader, ownerId, target, home, record, back }) {
    const resume = back || returnToReading(home);
    const page = screen(open, record.headword, resume, !!back);
    const container = el('div', '', 'history-record');
    const { form, manual } = forms.get(keyOf({ ...record, ownerId })) || {};
    if (form && form !== record.headword) {
        const original = el('div', manual ? msg('Введено · ') : msg('В книге · '), 'history-meta');
        original.append(el('b', form));
        container.append(original);
    }
    const when = el('div', '', 'history-meta');
    const article = el('div');
    container.append(when, article);
    page.append(container);
    renderArticle({
        host: article,
        item: record,
        reader,
        ownerId,
        target,
        current: () => article.isConnected,
    });
    if (!back) {
        container.append(
            button(
                msg('Всё сохранённое →'),
                () =>
                    showLibrary({
                        open,
                        reader,
                        ownerId,
                        target,
                        home,
                        resume,
                    }),
                'history-link',
                'history-open-all',
            ),
        );
    }
    // A previous addition on another device need not have a local timestamp.
    const receipt = record.addedAt
        ? record
        : (await receipts(ownerId, record.languageCode).catch(() => [])).find(
              (row) => row.entryId === record.entryId,
          );
    if (!container.isConnected || !receipt) return;
    const date = new Date(receipt.addedAt);
    write(when, msg('Добавлено {0} в {1}', () => dayLabel(date), () => clock(date)));
}

export async function showLibrary({ open, reader, ownerId, target, home, resume = returnToReading(home) }) {
    const content = el('div', '', 'history-library');
    function mount() {
        const page = screen(open, msg('Сохранённое'), resume);
        page.append(content);
        refreshLocale(content);
    }
    mount();
    const status = el('div', msg('Загружаем…'), 'history-meta');
    status.setAttribute('role', 'status');
    content.append(status);
    const rows = await receipts(ownerId).catch(() => null);
    if (!content.isConnected) return;
    if (!rows || !rows.length) {
        write(status, rows
            ? msg('Здесь появятся слова и фразы, добавленные в этом браузере.')
            : msg('Не удалось открыть сохранённое.'));
        return;
    }
    write(status, msg('В этом браузере'));
    const list = el('div', '', 'history-list');
    const bar = el('div', '', 'history-filters');
    const extra = el('div', '', 'history-filters history-range');
    extra.hidden = true;
    const all = button(msg('Все даты'), () => filter('all'), '', 'history-all');
    const today = button(msg('Сегодня'), () => filter('today'), '', 'history-today');
    const dates = button('…', () => {
        if (!extra.hidden) return filter('all');
        extra.hidden = false;
        dates.setAttribute('aria-expanded', String(!extra.hidden));
    });
    attribute(dates, 'title', msg('Другие даты'));
    attribute(dates, 'aria-label', msg('Другие даты'));
    dates.setAttribute('aria-expanded', 'false');
    const week = button(msg('За 7 дней'), () => filter('week'));
    const date = el('input');
    date.type = 'date';
    date.max = dateKey(new Date());
    attribute(date, 'aria-label', msg('День сохранения'));
    date.onchange = () => filter(date.value ? 'date' : 'all');
    bar.append(all, today, dates);
    extra.append(week, date);
    content.append(bar, extra, list);

    // Homonyms can share a short translation. In that case prefer the
    // individual definitions, so the two rows can be told apart before opening.
    const labels = new Map();
    function displaySense(title, item) {
        const key = JSON.stringify([item.languageCode, item.headword, item.label]);
        const group = labels.get(key) || new Map();
        group.set(item.entryId, { title, item });
        labels.set(key, group);
        for (const { title, item } of group.values()) {
            const short = group.size === 1 && item.label;
            const translated = short || item.description;
            title.textContent = translated || item.definition || item.example || item.label || '';
            title.lang = translated || title.textContent === item.label ? target : item.languageCode;
        }
    }

    function filter(period) {
        labels.clear();
        for (const [control, id] of [
            [all, 'all'],
            [today, 'today'],
            [week, 'week'],
        ])
            control.setAttribute('aria-pressed', String(period === id));
        if (period !== 'date') date.value = '';
        extra.hidden = period === 'today' || period === 'all';
        dates.setAttribute('aria-expanded', String(!extra.hidden));
        const now = new Date();
        const start = new Date(now);
        start.setDate(start.getDate() - 6);
        start.setHours(0, 0, 0, 0);
        const shown = rows.filter(
            (row) =>
                period === 'all' ||
                (period === 'week'
                    ? row.addedAt >= start.getTime()
                    : dateKey(new Date(row.addedAt)) === (period === 'today' ? dateKey(now) : date.value)),
        );
        list.replaceChildren();
        if (!shown.length) {
            list.append(
                el(
                    'div',
                    period === 'today' ? msg('За сегодня нет сохранений.') : msg('За это время нет сохранений.'),
                    'history-meta',
                ),
            );
            return;
        }
        let cursor = 0,
            last;
        const more = button(msg('Показать ещё'), next, 'history-link');
        function next() {
            more.remove();
            const end = Math.min(cursor + 5, shown.length);
            while (cursor < end) {
                const row = shown[cursor++];
                const day = new Date(row.addedAt);
                if (last !== dateKey(day)) {
                    last = dateKey(day);
                    list.append(
                        el('h3', last === dateKey(now) ? msg('Сегодня, {0}', () => dayLabel(day)) : () => dayLabel(day), 'history-date'),
                    );
                }
                const entry = el('div', '', 'history-slot');
                list.append(entry);
                load(row, entry);
            }
            if (cursor < shown.length) list.append(more);
        }
        next();
    }

    async function load(row, slot) {
        const { entryId, languageCode, addedAt } = row;
        slot.replaceChildren(el('span', msg('Загружаем…'), 'history-meta'));
        // Cache only while this list is open. Back restores the same DOM,
        // including focus, paging, filters and in-flight rows.
        row.pending ??= reader('recent', { ownerId, languageCode, entryId, target }).catch(() => null);
        const reply = await row.pending;
        if (!content.contains(slot)) return;
        if (!reply?.success) {
            row.pending = null;
            slot.replaceChildren(
                button(msg('Запись недоступна · Повторить'), () => load(row, slot), 'history-link'),
            );
            return;
        }
        const item = (row.item ??= { ...reply.result, entryId, languageCode, addedAt });
        const entry = button(
            '',
            () => {
                const main = content.closest('main');
                const scroll = main.scrollTop;
                showRecord({
                    open,
                    reader,
                    ownerId,
                    target,
                    home,
                    record: item,
                    back: () => {
                        displaySense(meaning, item);
                        mount();
                        main.scrollTop = scroll;
                        entry.focus({ preventScroll: true });
                    },
                });
            },
            'history-entry',
        );
        const text = el('span');
        const title = el('strong', item.headword, 'history-title');
        title.lang = languageCode;
        title.dir = 'auto';
        const meaning = el('small', '', 'history-sense');
        displaySense(meaning, item);
        meaning.dir = 'auto';
        text.append(title, meaning);
        const stamp = new Date(addedAt);
        const time = el('time', () => clock(stamp));
        time.dateTime = stamp.toISOString();
        entry.append(text, time);
        slot.replaceChildren(entry);
    }
    filter('all');
}
