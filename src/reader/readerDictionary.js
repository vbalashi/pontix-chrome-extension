import { el, button, input, field, select } from './readerSettings.js';

// DOM nodes are tied to the current lookup. Late responses may not redraw the next selection.
export function dictionary(api) {
    const { command, reader, session, explain, alive, source, toast, login } = api;
    const root = document.querySelector('#dictionary');
    let revision = 0;
    const drafts = new Map();
    const collections = new Map();
    let writing = false;
    function clear() {
        revision++;
        root.replaceChildren();
    }
    function note(parent, item) {
        const id = 'readerNote:' + item.ownerId + ':' + item.entryId;
        const holder = el('div');
        const toggle = button(
            'Моя заметка',
            async () => {
                const saved = (await chrome.storage.local.get(id))[id] || '';
                const area = input('Подсказка к значению', drafts.get(id) ?? saved, 1200, 'textarea');
                area.oninput = () => drafts.set(id, area.value);
                holder.replaceChildren(
                    field('Заметка только в этом профиле Chrome', area),
                    button(
                        'Сохранить заметку',
                        async () => {
                            const text = area.value.trim();
                            if (text) await chrome.storage.local.set({ [id]: text });
                            else await chrome.storage.local.remove(id);
                            drafts.delete(id);
                            show(text);
                        },
                        'soft',
                    ),
                );
                area.focus();
            },
            'muted',
        );
        function show(text) {
            holder.replaceChildren();
            if (text) holder.append(el('p', text, 'note'));
            holder.append(toggle);
        }
        parent.append(holder);
        chrome.storage.local.get(id).then((r) => show(r[id]));
    }
    function selectionList(container, item, refresh) {
        const lang = item.languageCode;
        const pref = 'readerDestination:' + item.ownerId + ':' + lang;
        const first = 'Из Pontix · ' + lang.toUpperCase();
        const sel = select({ '': first }, '', 'Коллекция для ' + item.headword);
        container.append(sel);
        sel.disabled = true;
        const k = item.ownerId + ':' + lang;
        if (!collections.has(k))
            collections.set(k, command('platformCollections', { ownerId: item.ownerId, languageCode: lang }));
        Promise.all([collections.get(k), chrome.storage.local.get(pref)]).then(([reply, prefs]) => {
            if (!container.isConnected) return;
            if (!reply.success) {
                collections.delete(k);
                container.append(el('p', explain(reply), 'error'), button('Повторить', refresh));
                return;
            }
            const rows = reply.result.collections;
            const legacy = 'From Pontix · ' + lang.toUpperCase();
            const auto =
                rows.find((l) => l.name.toLowerCase() === first.toLowerCase()) ||
                rows.find((l) => l.name.toLowerCase() === legacy.toLowerCase());
            sel.replaceChildren();
            if (!auto) sel.add(new Option(first + ' · создать при сохранении', ''));
            for (const l of rows) sel.add(new Option(l.name + '  ·  ' + l.itemCount, l.id));
            const chosen = rows.find((l) => l.id === prefs[pref]) || auto;
            sel.value = chosen?.id || '';
            sel.disabled = false;
            sel.onchange = async () => {
                await chrome.storage.local.set({ [pref]: sel.value });
                change();
            };
            function change() {
                container.dispatchEvent(new CustomEvent('destination', { detail: { ready: true } }));
            }
            if (reply.result.truncated)
                container.append(
                    el('small', 'Список показан не полностью. Выберите существующую коллекцию.'),
                );
            change();
        });
        return sel;
    }
    async function lookup(query, language, options = {}) {
        if (!query || !language || !alive()) return;
        const seq = ++revision;
        const current = () => seq === revision && alive();
        const retry = () => lookup(query, language, options);
        const title = el('div', '', 'title');
        title.append(el('span', 'Словарь 2000NL  ·  ' + language.toUpperCase(), 'tag'));
        if (options.child) title.append(button('К выделению', api.restore, 'muted'));
        root.replaceChildren(title);
        if (!session.connected) {
            root.append(
                el('p', 'Войдите, чтобы проверить значение и сохранить его в коллекцию.', 'muted'),
                button('Войти в 2000NL', login, 'soft', 'connect-sign-in'),
            );
            return;
        }
        const work = el('div');
        work.id = 'connect-result';
        work.append(el('p', 'Ищем значение…', 'muted'));
        root.append(work);
        const response = await command('platformLookup', {
            query,
            languageCode: language,
            ...(options.context && { contextText: options.context }),
        });
        if (!current()) return;
        work.replaceChildren();
        if (!response.success) {
            work.append(el('p', explain(response), 'error'), button('Повторить поиск', retry));
            return;
        }
        const found = response.result.items;
        const unique = new Map();
        for (const it of found) if (it.entryId && !unique.has(it.entryId)) unique.set(it.entryId, it);
        const entries = [...unique.values()];
        const exact = entries.filter((i) => i.matchRelation === 'exact');
        const alternatives = entries.filter((i) => i.matchRelation !== 'exact');
        const binding = source();
        const owner = session.user?.id;
        const languageCode = language;
        if (options.prefer)
            exact.sort((a, b) => Number(b.entryId === options.prefer) - Number(a.entryId === options.prefer));
        const recheck = (word, id) => lookup(word, language, { child: true, prefer: id });
        if (options.prefer && !exact.some((i) => i.entryId === options.prefer)) {
            work.append(
                el('p', 'Точное значение изменилось. Проверьте варианты перед сохранением.', 'muted'),
            );
        }
        async function mutate(action, fields, label) {
            if (writing || !current()) return;
            writing = true;
            work.inert = true;
            toast('Проверяем значение…');
            try {
                const reply = await reader(action, {
                    languageCode,
                    ownerId: owner,
                    sourceBinding: binding,
                    ...fields,
                });
                collections.clear();
                if (!current()) return;
                if (reply.success) {
                    toast(
                        reply.result.recentFailed
                            ? 'Сохранено в 2000NL. Не удалось обновить «Недавние».'
                            : reply.result.already && !fields.learn
                              ? 'Значение уже в коллекции.'
                              : label,
                    );
                    await recheck(fields.headword, reply.result.entryId);
                } else {
                    toast(explain(reply), true);
                    if (
                        [
                            'duplicate_user_entry',
                            'existing_entry',
                            'refresh_entry',
                            'created_not_collected',
                            'collected_not_started',
                            'entry_unavailable',
                        ].includes(reply.error)
                    ) {
                        await recheck(fields.headword, fields.entryId);
                    }
                }
            } finally {
                writing = false;
                work.inert = false;
            }
        }
        function renderEntry(item) {
            const entry = el('article', '', 'entry');
            const name = el('h3', item.headword, 'headword');
            name.dir = 'auto';
            entry.append(name);
            const meta = [item.partOfSpeech, item.dictionaryName].filter(Boolean).join(' · ');
            if (meta) entry.append(el('small', meta));
            const values = [
                ...new Set(
                    [item.headwordTranslation, item.definitionTranslation, item.definition].filter(Boolean),
                ),
            ];
            values.forEach((v, i) => entry.append(el('p', v, i ? 'muted' : 'definition')));
            if (!values.length) entry.append(el('p', 'В словаре нет краткого определения.', 'muted'));
            if (!owner || item.ownerId !== owner || item.languageCode !== language) {
                entry.append(el('p', 'Проверьте аккаунт и язык статьи.', 'muted'));
                return entry;
            }
            if (binding && item.canCollect) {
                const controls = el('div', '', 'controls');
                const target = el('div');
                const dest = selectionList(target, item, retry);
                const fields = () => ({
                    entryId: item.entryId,
                    headword: item.headword,
                    ...(dest.value && { listId: dest.value }),
                });
                const collect = button(
                    'В коллекцию',
                    () => mutate('add', { ...fields(), learn: false }, 'Сохранено в коллекцию.'),
                    'soft',
                );
                collect.dataset.collect = item.entryId;
                const learn = button(
                    'Учить',
                    () => mutate('add', { ...fields(), learn: true }, 'В коллекции и в обучении.'),
                    'primary',
                );
                learn.dataset.learn = item.entryId;
                learn.disabled = collect.disabled = true;
                target.addEventListener('destination', () => {
                    const member = item.collectionIds?.includes(dest.value);
                    collect.textContent = member ? '✓ В коллекции' : 'В коллекцию';
                    collect.disabled = !!member;
                    learn.disabled = false;
                });
                if (item.actions.includes('train')) controls.append(learn);
                controls.append(collect);
                if (item.actions.includes('remember') || item.actions.includes('forgot')) {
                    const review = el('div', '', 'controls');
                    for (const op of ['remember', 'forgot'])
                        if (item.actions.includes(op)) {
                            const grade = button(
                                op === 'remember' ? 'Помню' : 'Забыл',
                                () =>
                                    mutate(
                                        'grade',
                                        { entryId: item.entryId, headword: item.headword, operation: op },
                                        'Оценка учтена.',
                                    ),
                                'soft',
                            );
                            grade.dataset.grade = op;
                            review.append(grade);
                        }
                    entry.append(el('p', 'Уже учу · отметить повторение', 'muted'), review);
                }
                entry.append(field('Коллекция', target), controls);
            } else if (!binding)
                entry.append(
                    el(
                        'p',
                        'Для записи выделите текст на странице. Ручной поиск доступен без привязки к сайту.',
                        'muted',
                    ),
                );
            note(entry, item);
            return entry;
        }
        if (!exact.length) work.append(el('p', '«' + query + '» · Точного совпадения нет.'));
        for (const item of exact) work.append(renderEntry(item));
        if (alternatives.length) work.append(el('h3', 'Похожие формы и значения'));
        for (const it of alternatives) {
            const b = button(it.headword + '  ›', () => recheck(it.headword, it.entryId), 'option');
            b.append(
                el(
                    'small',
                    it.headwordTranslation || it.definitionTranslation || it.definition || 'Открыть значение',
                ),
            );
            work.append(b, el('br'));
        }
        const canCreate = !found.some((it) => ['exact', 'inflection'].includes(it.matchRelation));
        if (owner && binding && canCreate && query.length <= 300) {
            const draftArea = el('div', '', 'separate');
            const preview = button(
                'Подготовить статью с ИИ',
                async () => {
                    preview.disabled = true;
                    const proposal = await command('platformCardDraft', {
                        text: query,
                        languageCode,
                        contextText: options.context || query,
                    });
                    if (!current()) return;
                    preview.disabled = false;
                    if (!proposal.success) return toast(explain(proposal), true);
                    const { draft } = proposal.result;
                    if (draft.ownerId !== owner || draft.languageCode !== language)
                        return toast('Проверьте аккаунт и язык черновика.', true);
                    const found = await command('platformLookup', { query: draft.headword, languageCode });
                    if (!current()) return;
                    if (!found.success) return toast(explain(found), true);
                    if (found.result.items.some((i) => ['exact', 'inflection'].includes(i.matchRelation))) {
                        toast('Словарная форма уже есть. Выберите значение.');
                        return recheck(draft.headword);
                    }
                    const target = el('div');
                    const dest = selectionList(
                        target,
                        { ownerId: owner, languageCode, headword: draft.headword },
                        retry,
                    );
                    const save = button(
                        'Проверить и сохранить',
                        () =>
                            mutate(
                                'generated',
                                {
                                    draft,
                                    headword: draft.headword,
                                    ...(dest.value && { listId: dest.value }),
                                },
                                'Статья добавлена.',
                            ),
                        'primary',
                        'save-generated',
                    );
                    save.disabled = true;
                    target.addEventListener('destination', () => {
                        save.disabled = false;
                    });
                    draftArea.replaceChildren(
                        el('small', 'Черновик ИИ · проверьте перед записью'),
                        el('h3', draft.headword),
                        el('p', draft.definition),
                        el('p', draft.example, 'muted'),
                        el('p', draft.notes, 'muted'),
                        field('Коллекция', target),
                        save,
                        button('Отмена', () => draftArea.replaceChildren(preview), 'muted'),
                    );
                },
                'soft',
                'generate-entry',
            );
            draftArea.append(
                preview,
                el('p', '2000NL получит выделение и предложение. Действуют лимиты вашего аккаунта.', 'muted'),
            );
            work.append(draftArea);
            const box = el('div', '', 'controls');
            const make = button(
                'Написать самостоятельно',
                () => {
                    box.className = '';
                    const head = input('Слово или выражение', query.slice(0, 300), 300);
                    const meaning = input('Значение', '', 2000, 'textarea');
                    const notes = input('Комментарий к статье', '', 1500, 'textarea');
                    const target = el('div');
                    const dest = selectionList(
                        target,
                        { ownerId: owner, languageCode, headword: query },
                        retry,
                    );
                    const send = button(
                        'Проверить и сохранить',
                        () => {
                            if (!head.value.trim() || !meaning.value.trim())
                                return toast('Укажите слово и значение.', true);
                            mutate(
                                'create',
                                {
                                    headword: head.value.trim(),
                                    definition: meaning.value.trim(),
                                    notes: notes.value.trim(),
                                    ...(dest.value && { listId: dest.value }),
                                },
                                'Создана личная статья в коллекции.',
                            );
                        },
                        'primary',
                        'create-entry',
                    );
                    send.disabled = true;
                    target.addEventListener('destination', () => {
                        send.disabled = false;
                    });
                    box.replaceChildren(
                        field('Словарная форма · ' + language.toUpperCase(), head),
                        field('Значение', meaning),
                        field('Комментарий будет частью статьи', notes),
                        field('Коллекция', target),
                        send,
                    );
                    head.focus();
                },
                'soft',
                'new-entry',
            );
            box.append(make);
            work.append(box);
        }
        if (!binding && !exact.length)
            work.append(el('p', 'Сохранение доступно для выделенного на сайте текста.', 'muted'));
        const form = el('details');
        const head = input('Словарная форма', query, 300);
        form.append(
            el('summary', 'Проверить другую форму'),
            field('Как искать в словаре', head),
            button(
                'Найти',
                () => {
                    if (head.value.trim()) lookup(head.value.trim(), language, { child: true });
                },
                'soft',
            ),
        );
        work.append(form);
    }
    return { lookup, clear };
}
