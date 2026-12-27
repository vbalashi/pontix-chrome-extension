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
    target,
    hints,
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
        target,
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
    if (!candidates.length) {
        host.replaceChildren(el('p', 'Это значение нельзя добавить в коллекцию.', 'muted'));
        return;
    }
    const rows = candidates.map((item) => ({
        item,
        label: (item.translationLanguage === target && item.headwordTranslation) || item.nativeTranslation,
        description:
            item.languageCode === target
                ? item.definition
                : item.definitionLanguage === target
                  ? item.definitionTranslation
                  : '',
    }));
    async function localize(row, observeOnly) {
        if (!current()) return;
        const args = { ownerId, entryId: row.item.entryId, target, observeOnly };
        for (let i = 0; i < 5 && current(); i++) {
            const reply = await reader('meaningTranslation', args);
            if (!reply?.success || !current()) return;
            if (reply.result.status === 'ready') {
                row.label = reply.result.label;
                row.description = reply.result.description;
                return;
            }
            if (observeOnly || reply.result.status !== 'pending') return;
            args.observeOnly = true;
            await new Promise((done) => setTimeout(done, 1500));
        }
    }
    const missing = () =>
        rows.filter((r) => !r.label && !r.description && r.item.languageCode !== target && r.item.definition);
    await Promise.all(missing().map((row) => localize(row, true)));
    if (!current()) return;
    const normalize = (s) =>
        s
            ?.normalize('NFC')
            .trim()
            .toLowerCase()
            .replace(/[.,;:!?]+$/u, '');
    function show() {
        const matches = rows.filter(({ item, label }) => {
            const same = (term, lang) => term && lang && normalize(term) === normalize(hints[lang]);
            return same(label, target) || same(item.headwordTranslation, item.translationLanguage);
        });
        const best = matches.length === 1 && rows.length > 1 ? matches[0] : null;
        const codes = new Set(rows.map((r) => r.item.languageCode));
        const title =
            codes.size === 1
                ? 'Добавить в «Из Pontix · ' + rows[0].item.languageCode.toUpperCase() + '»'
                : 'Выберите значение и язык';
        host.replaceChildren(el('strong', title, 'collect-title'));
        const rest = el('details', '', 'other-meanings');
        rest.append(el('summary', 'Другие значения (' + (rows.length - 1) + ')'));
        function choice({ item, label, description }, container) {
            const contextLabel = item === best?.item && !label && !description ? hints[target] : '';
            const name =
                label || description || contextLabel || item.definition || item.example || item.headword;
            const control = button(
                '',
                async () => {
                    if (!current() || host.inert) return;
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
                    if (result.success) return onSaved({ ...result.result, languageCode: item.languageCode });
                    host.querySelector('.error')?.remove();
                    host.append(
                        el(
                            'p',
                            result.error === 'stale_selection'
                                ? 'Выделите фрагмент ещё раз.'
                                : 'Не удалось подтвердить сохранение. Проверьте коллекцию перед повтором.',
                            'error',
                        ),
                    );
                },
                'reading-choice',
            );
            const source = item.personal ? 'Мой словарь' : item.dictionaryName || 'Словарь 2000nl';
            const title = el('span', name, 'sense-name');
            const more = contextLabel
                ? item.definition
                : label && description && normalize(description) !== normalize(label)
                  ? description
                  : '';
            const meta = [
                item.headword.toLowerCase() !== query.toLowerCase() ? item.headword : '',
                source,
                codes.size > 1 ? item.languageCode.toUpperCase() : '',
            ]
                .filter(Boolean)
                .join(' · ');
            control.append(title);
            if (more) control.append(el('span', more, 'sense-description'));
            control.append(el('span', meta, 'sense-source'));
            control.setAttribute(
                'aria-label',
                'Добавить в «Из Pontix · ' + item.languageCode.toUpperCase() + '» — ' + name + ' · ' + meta,
            );
            container.append(control);
        }
        if (best) {
            choice(best, host);
            for (const row of rows) if (row !== best) choice(row, rest);
            host.append(rest);
        } else for (const row of rows) choice(row, host);
        const about = el('details', '', 'other-meanings meaning-origin');
        about.append(
            el('summary', 'Откуда эти значения?'),
            el(
                'p',
                'Это готовые статьи из доступных вам словарей 2000nl. Нажмите на нужное значение, чтобы добавить его в свою коллекцию. Копии статьи не будет.',
            ),
        );
        const language = (code) => languages[code]?.toLowerCase() || code.toUpperCase();
        const account = candidates.find((item) => item.accountLanguage)?.accountLanguage;
        const summaryLanguages = [
            ...new Set(
                candidates
                    .filter((item) => item.definitionTranslation && item.definitionLanguage)
                    .map((item) => item.definitionLanguage),
            ),
        ];
        if (account) about.append(el('p', 'Язык перевода словаря в 2000nl — ' + language(account) + '.'));
        if (summaryLanguages.length)
            about.append(
                el(
                    'p',
                    'Язык переведённых определений в статьях — ' +
                        summaryLanguages.map(language).join(', ') +
                        '.',
                ),
            );
        host.append(about);
        const absent = missing();
        if (absent.length) {
            const translate = button(
                'Перевести значения · ' + target.toUpperCase(),
                async () => {
                    if (!current()) return;
                    translate.disabled = true;
                    translate.textContent = 'Переводим…';
                    await Promise.all(absent.map((row) => localize(row, false)));
                    if (!current()) return;
                    show();
                    if (missing().length) host.append(el('p', 'Часть переводов пока недоступна.', 'muted'));
                },
                'muted',
                'translate-meanings',
            );
            host.querySelector('.collect-title').after(translate);
        }
    }
    show();
}
