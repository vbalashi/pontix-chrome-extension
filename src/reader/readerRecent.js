import { el, button, field, input, select, languages } from './readerSettings.js';

// Recent membership receipts are local. Resolve each meaning under current server permissions.
export function recentScreen({ session, open, command, reader, lang, explain }) {
    const ownerId = session.user?.id;
    if (!ownerId) return;
    const page = open('Недавние');
    const language = select(languages, lang(), 'Язык слов');
    const list = select({ '': 'Все коллекции' }, '', 'Коллекция');
    const period = select(
        {
            all: 'Сначала новые',
            today: 'Сегодня',
            week: 'За 7 дней',
            month: 'За 30 дней',
            day: 'Выбрать дату',
        },
        'all',
        'Период добавления',
    );
    const day = input('Дата добавления', '', 10, 'date');
    const dayField = field('Дата добавления', day);
    dayField.hidden = true;
    const criteria = el('div', '', 'row');
    criteria.append(language, period);
    const results = el('div');
    results.id = 'recent-entries';
    const clear = button(
        'Очистить историю этого языка',
        async (event) => {
            const target = event.currentTarget;
            if (!target.dataset.confirm) {
                target.textContent = 'Подтвердить очистку на устройстве';
                target.dataset.confirm = 'yes';
                return;
            }
            await chrome.storage.local.remove(key());
            await load();
        },
        'muted',
    );
    const key = () => 'readerRecent:' + ownerId + ':' + language.value;
    page.append(
        el(
            'p',
            'Последние 100 добавлений на язык из этого профиля Chrome. Даты местные. Повторное чтение дату не меняет.',
            'muted',
        ),
        el('br'),
        criteria,
        dayField,
        field('Коллекция', list),
        results,
        el('hr'),
        clear,
        el('p', 'Очистка истории оставит коллекции и обучение в 2000NL без изменений.', 'muted'),
    );
    let rows = [],
        generation = 0,
        render = 0;
    async function load() {
        const seq = ++generation;
        render++;
        list.disabled = true;
        clear.hidden = true;
        clear.textContent = 'Очистить историю этого языка';
        delete clear.dataset.confirm;
        rows = [];
        results.replaceChildren(el('p', 'Загружаем…', 'muted'));
        const id = key();
        const saved = await chrome.storage.local.get(id);
        if (seq !== generation || !results.isConnected) return;
        const localRows = saved[id] || [];
        const catalog = localRows.length
            ? await command('platformCollections', { ownerId, languageCode: language.value })
            : null;
        if (seq !== generation || !results.isConnected) return;
        const names = new Map((catalog?.result?.collections || []).map((l) => [l.id, l.name]));
        list.replaceChildren(new Option('Все коллекции', ''));
        const ids = [...new Set(localRows.map((r) => r.listId))];
        ids.forEach((id, index) => list.add(new Option(names.get(id) || 'Коллекция ' + (index + 1), id)));
        list.disabled = ids.length < 2;
        clear.hidden = !localRows.length;
        rows = localRows;
        draw();
    }
    const localDate = (d) =>
        [
            d.getFullYear(),
            String(d.getMonth() + 1).padStart(2, '0'),
            String(d.getDate()).padStart(2, '0'),
        ].join('-');
    function draw() {
        const seq = ++render;
        const current = () => seq === render && results.isConnected && session.user?.id === ownerId;
        const code = language.value;
        dayField.hidden = period.value !== 'day';
        if (!day.value) day.value = localDate(new Date());
        const from = new Date();
        from.setHours(0, 0, 0, 0);
        from.setDate(from.getDate() - (period.value === 'week' ? 6 : period.value === 'month' ? 29 : 0));
        const matched = rows.filter(
            (r) =>
                (!list.value || r.listId === list.value) &&
                (period.value === 'all' ||
                    (period.value === 'day'
                        ? localDate(new Date(r.addedAt)) === day.value
                        : r.addedAt >= from)),
        );
        results.replaceChildren(
            el(
                'p',
                matched.length ? 'Добавлено · ' + matched.length : 'За этот период добавлений нет.',
                'muted',
            ),
        );
        let cursor = 0;
        const more = button('Ещё', next, 'soft');
        async function next() {
            more.remove();
            const end = Math.min(cursor + 5, matched.length);
            while (current() && cursor < end) {
                const row = matched[cursor++];
                const box = el('details', '', 'recent-entry');
                const title = el('summary', 'Загружаем…');
                box.append(title);
                results.append(box);
                const reply = await reader('recent', { ownerId, entryId: row.entryId, languageCode: code });
                if (!current()) return;
                const when = new Date(row.addedAt).toLocaleString('ru-RU', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                });
                title.textContent = reply.success ? reply.result.headword : 'Статья недоступна';
                title.append(el('small', when));
                if (!reply.success) {
                    box.append(el('p', explain(reply), 'error'));
                    continue;
                }
                const { definition, example } = reply.result;
                box.append(el('p', definition || 'Нет краткого определения.'));
                if (example) box.append(el('p', example, 'muted'));
                const noteKey = 'readerNote:' + ownerId + ':' + row.entryId;
                const note = (await chrome.storage.local.get(noteKey))[noteKey];
                if (note) box.append(el('p', note, 'note'));
            }
            if (current() && cursor < matched.length) results.append(more);
        }
        next();
    }
    language.onchange = load;
    list.onchange = period.onchange = day.onchange = draw;
    load();
}
