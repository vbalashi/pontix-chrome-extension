import { button, el, select, languages } from './readerSettings.js';

// Recent additions are local receipts, never a mirror of the account or a history of lookups.
const dateKey = (d) =>
    [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
        '-',
    );
export async function showLibrary({ open, reader, ownerId }) {
    const page = open('Мои слова и фразы');
    const intro = el(
        'p',
        'Слова хранятся в 2000nl. Здесь видны недавние сохранения из этого браузера.',
        'muted',
    );
    const list = el('div', '', 'reading-list');
    page.append(intro, list);
    const prefix = 'readerRecent:' + ownerId + ':';
    const keys = chrome.storage.local.getKeys
        ? (await chrome.storage.local.getKeys()).filter((key) => key.startsWith(prefix))
        : Object.keys(languages).map((code) => prefix + code);
    const data = keys.length ? await chrome.storage.local.get(keys) : {};
    if (!list.isConnected) return;
    const rows = keys
        .flatMap((key) => (data[key] || []).map((r) => ({ ...r, languageCode: key.slice(prefix.length) })))
        .sort((a, b) => b.addedAt - a.addedAt);
    if (!rows.length) {
        list.append(el('p', 'Здесь появятся слова и фразы, которые вы сохраните при чтении.'));
        return;
    }
    const period = select(
        { all: 'За всё время', today: 'Сегодня', week: 'За 7 дней', date: 'Выбрать день…' },
        'all',
        'Когда сохранили',
    );
    const date = el('input');
    date.type = 'date';
    date.max = date.value = dateKey(new Date());
    date.setAttribute('aria-label', 'День сохранения');
    const line = el('div', '', 'row');
    line.append(period, date);
    list.before(line);
    let version = 0;
    async function draw() {
        const rev = ++version;
        date.hidden = period.value !== 'date';
        list.replaceChildren();
        const now = new Date(),
            start = new Date();
        start.setDate(start.getDate() - 6);
        start.setHours(0, 0, 0, 0);
        const shown = rows.filter(
            (r) =>
                period.value === 'all' ||
                (period.value === 'week'
                    ? r.addedAt >= start.getTime()
                    : dateKey(new Date(r.addedAt)) ===
                      (period.value === 'today' ? dateKey(now) : date.value)),
        );
        if (!shown.length) {
            list.append(el('p', 'За это время ничего не сохранено.'));
            return;
        }
        let cursor = 0,
            last;
        const more = button('Показать ещё', next, 'soft');
        async function next() {
            more.remove();
            const end = Math.min(cursor + 5, shown.length);
            while (cursor < end && list.isConnected && rev === version) {
                const row = shown[cursor++],
                    when = new Date(row.addedAt);
                if (last !== dateKey(when)) {
                    last = dateKey(when);
                    list.append(
                        el(
                            'h3',
                            last === dateKey(now)
                                ? 'Сегодня'
                                : when.toLocaleDateString('ru-RU', { dateStyle: 'long' }),
                        ),
                    );
                }
                const entry = el('div', '', 'reading-entry');
                list.append(entry);
                const result = await reader('recent', {
                    ownerId,
                    entryId: row.entryId,
                    languageCode: row.languageCode,
                });
                if (!entry.isConnected || rev !== version) return;
                if (!result.success) {
                    entry.append(el('p', 'Значение недоступно.'));
                    continue;
                }
                const { headword, definition, translation, example } = result.result;
                entry.append(el('strong', headword), el('p', definition || translation || example || ''));
            }
            if (cursor < shown.length && list.isConnected && rev === version) list.append(more);
        }
        await next();
    }
    period.onchange = date.onchange = draw;
    await draw();
}

export async function chooseMeaning({
    selection,
    ownerId,
    languageCode,
    reader,
    host,
    current,
    onSaved,
    onMissing,
}) {
    const query = selection.selectedText.replace(/^[\s«“”"‘’(]+|[\s»“”"‘’).,;:!?]+$/gu, '');
    host.replaceChildren(el('small', 'Ищем значение…'));
    const matches = await reader('readingLookup', {
        ownerId,
        languageCode,
        text: query,
        context: selection.sentence || selection.selectedText,
    });
    if (!current()) return;
    if (!matches.success) {
        host.replaceChildren(el('p', 'Не удалось проверить словарь. Попробуйте ещё раз.'));
        return;
    }
    const candidates = [
        ...new Map(
            matches.result.items
                .filter((item) => item.canCollect && ['exact', 'inflection'].includes(item.matchRelation))
                .map((item) => [item.entryId, item]),
        ).values(),
    ];
    if (
        !candidates.length &&
        onMissing &&
        !matches.result.items.some((item) => ['exact', 'inflection'].includes(item.matchRelation))
    ) {
        return onMissing({
            host,
            selection: { ...selection, selectedText: query },
            languageCode,
            ownerId,
            reader,
            current,
            onSaved,
        });
    }
    host.replaceChildren(
        el(
            'p',
            candidates.length
                ? 'Какое значение сохранить в 2000nl?'
                : 'В словаре пока нет подходящего значения.',
            'muted',
        ),
    );
    for (const item of candidates) {
        const choice = button(
            item.headword,
            async () => {
                host.inert = true;
                const result = await reader('add', {
                    ownerId,
                    languageCode: item.languageCode,
                    headword: item.headword,
                    entryId: item.entryId,
                    learn: false,
                    sourceBinding: selection.sourceBinding,
                });
                if (!current()) return;
                host.inert = false;
                if (result.success) {
                    onSaved(result.result);
                    return;
                }
                host.querySelector('.error')?.remove();
                host.append(
                    el(
                        'p',
                        result.error === 'stale_selection'
                            ? 'Выделите фрагмент ещё раз.'
                            : 'Сохранение не подтверждено. Проверьте свои слова перед повтором.',
                        'error',
                    ),
                );
            },
            'reading-choice',
        );
        const meaning = item.definitionTranslation || item.headwordTranslation || item.definition;
        if (meaning) choice.append(el('span', meaning));
        host.append(choice);
    }
}
