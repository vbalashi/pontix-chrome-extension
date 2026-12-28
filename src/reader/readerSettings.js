import { textNode, write, attribute, msg } from './readingLocale.js';

export const languages = {
    nl: 'Нидерландский',
    en: 'Английский',
    ru: 'Русский',
    de: 'Немецкий',
    fr: 'Французский',
    es: 'Испанский',
    it: 'Итальянский',
    pt: 'Португальский',
    uk: 'Украинский',
    pl: 'Польский',
    sv: 'Шведский',
    tr: 'Турецкий',
    zh: 'Китайский',
    ja: 'Японский',
};
export const providers = {
    platform: '2000nl',
    memory: 'MyMemory',
    google: 'Google',
    deepl: 'DeepL',
    openai: 'OpenAI',
};
export const defaults = {
    source: 'nl',
    theme: 'system',
    active: 0,
    sites: {},
    profiles: [
        {
            name: 'Чтение',
            services: [
                ['ru', 'memory'],
                ['en', 'memory'],
            ],
        },
        {
            name: 'Новости',
            services: [
                ['ru', 'platform'],
                ['ru', 'memory'],
                ['en', 'platform'],
            ],
        },
        {
            name: 'Работа',
            services: [
                ['nl', 'platform'],
                ['de', 'platform'],
            ],
        },
        { name: 'Толкование', services: [] },
    ],
};
export const el = (tag, text = '', cls = '') => {
    const node = document.createElement(tag);
    if (text) node.append(textNode(text));
    if (cls) node.className = cls;
    return node;
};
export function button(text, handler, cls = '', id = '') {
    const b = el('button', text, cls);
    b.type = 'button';
    if (id) b.id = id;
    b.addEventListener('click', handler);
    return b;
}
export function select(items, value, title) {
    const sel = el('select');
    attribute(sel, 'aria-label', title);
    for (const [code, label] of Object.entries(items)) {
        const option = new Option('', code);
        write(option, languages[code] === label ? msg(label) : label);
        sel.add(option);
    }
    sel.value = value;
    return sel;
}
export function field(title, node) {
    const label = el('label', title);
    label.append(node);
    return label;
}
export function input(title, initial = '', length = 100, kind = 'text') {
    const n = el(kind === 'textarea' ? 'textarea' : 'input');
    if (kind !== 'textarea') n.type = kind;
    n.setAttribute('aria-label', title);
    n.autocomplete = 'off';
    n.placeholder = title;
    n.maxLength = length;
    n.value = initial;
    return n;
}
export function screens(api) {
    const { state, open, home, persist, toast, session, update, grant } = api;
    function profiles() {
        const page = open('Профили чтения');
        state.profiles.forEach(({ name, services }, index) => {
            const b = button(
                (index === state.active ? '✓  ' : '') + name,
                async () => {
                    state.active = index;
                    await persist();
                    home();
                    update();
                },
                'option',
            );
            b.append(
                el(
                    'small',
                    services.map(([l, p]) => l.toUpperCase() + ' · ' + providers[p]).join('   /   ') ||
                        'Словарь на языке текста',
                ),
            );
            page.append(b);
        });
        page.append(
            el('hr'),
            button('Настроить текущий профиль', () => edit(false), 'option'),
            button('＋  Новый профиль', () => edit(true), 'option'),
        );
    }
    function edit(isNew) {
        const page = open(isNew ? 'Новый профиль' : 'Настройка профиля', profiles);
        const profile = structuredClone(state.profiles[state.active]);
        const name = input('Название', isNew ? '' : profile.name, 26);
        const rows = el('div');
        const langOptions = Object.fromEntries(Object.keys(languages).map((l) => [l, l.toUpperCase()]));
        function draw() {
            rows.replaceChildren();
            profile.services.forEach(([l, p], i) => {
                const row = el('div', '', 'row');
                const language = select(langOptions, l, 'Язык ответа ' + (i + 1));
                const provider = select(providers, p, 'Переводчик ' + (i + 1));
                language.onchange = () => (profile.services[i][0] = language.value);
                provider.onchange = () => (profile.services[i][1] = provider.value);
                const del = button(
                    '×',
                    () => {
                        profile.services.splice(i, 1);
                        draw();
                    },
                    'icon',
                );
                del.setAttribute('aria-label', 'Удалить переводчик ' + (i + 1));
                row.append(language, provider, del);
                rows.append(row);
            });
        }
        draw();
        page.append(
            field('Название', name),
            el('h3', 'Переводчики'),
            el(
                'p',
                'По одному основному ответу на язык. Дополнительные варианты можно раскрыть. Удалите все строки для режима словаря.',
                'muted',
            ),
            el('br'),
            rows,
            button(
                '＋  Добавить переводчик',
                () => {
                    if (profile.services.length >= 10) return toast('До десяти переводчиков в профиле.');
                    profile.services.push(['ru', 'platform']);
                    draw();
                },
                'soft',
                'add-service',
            ),
            el('hr'),
            button(
                'Сохранить профиль',
                async () => {
                    if (!name.value.trim()) return toast('Укажите название.');
                    if (new Set(profile.services.map((s) => s.join(':'))).size !== profile.services.length)
                        return toast('Одна и та же пара языка и сервиса уже есть.');
                    profile.name = name.value.trim();
                    if (isNew) state.active = state.profiles.length;
                    state.profiles[state.active] = profile;
                    await persist();
                    home();
                    update();
                },
                'primary',
                'save-profile',
            ),
        );
        if (!isNew && state.profiles.length > 1)
            page.append(
                el('br'),
                button(
                    'Удалить профиль',
                    (event) => {
                        if (!event.currentTarget.dataset.sure) {
                            event.currentTarget.dataset.sure = '1';
                            event.currentTarget.textContent = 'Подтвердить удаление';
                            return;
                        }
                        state.profiles.splice(state.active, 1);
                        state.active = 0;
                        persist();
                        profiles();
                        update();
                    },
                    'muted',
                ),
            );
    }
    function settings() {
        const page = open('Настройки');
        const theme = select(
            { system: 'Как в системе', light: 'Светлая', dark: 'Тёмная' },
            state.theme,
            'Оформление',
        );
        theme.id = 'theme';
        theme.onchange = () => {
            state.theme = theme.value;
            persist();
        };
        page.append(
            button(
                'Перейти к новой панели чтения',
                async () => {
                    state.readingHome = true;
                    await persist();
                    location.reload();
                },
                'soft',
            ),
            field('Оформление', theme),
            button('Профили и переводчики  ›', profiles, 'option'),
            el('hr'),
            el('h3', '2000nl'),
            el(
                'p',
                session.connected
                    ? 'Подключено' + (session.user?.email ? ' · ' + session.user.email : '')
                    : 'Войдите для словаря, контекстных переводов и обучения.',
                'muted',
            ),
            button(
                session.connected ? 'Отключить 2000nl' : 'Войти в 2000nl',
                api.auth,
                'soft',
                'connect-session',
            ),
            el(
                'p',
                'Сохранение и оценки меняют данные подключённого аккаунта. При начале обучения и оценке передаётся источник страницы.',
                'muted',
            ),
            el('hr'),
            el('h3', 'Автоматический разбор'),
            el(
                'p',
                'Только для выбранного сайта и текущего профиля. Выделение уходит его переводчикам. 2000nl получает запрос к словарю, если вы вошли. 2000nl, OpenAI и DeepL получают также предложение.',
                'muted',
            ),
        );
        if (api.origin())
            page.append(
                button(api.enabled() ? 'Отключить для этого сайта' : 'Настроить для этого сайта', grant),
            );
        page.append(
            button(
                'Сбросить разрешения для всех сайтов',
                async () => {
                    state.sites = {};
                    await persist();
                    settings();
                    update();
                },
                'muted',
            ),
            el('hr'),
            el('h3', 'Личные ключи'),
            el(
                'p',
                'Для MyMemory и Google ключ не нужен. DeepL и OpenAI используют ваши тарифы. Ключи остаются в локальном хранилище расширения.',
                'muted',
            ),
        );
        for (const provider of ['deepl', 'openai']) {
            const key = input('Ключ ' + providers[provider], '', 512, 'password');
            const status = el('small');
            const info = async () => {
                const { readerKeys = {} } = await chrome.storage.local.get('readerKeys');
                status.textContent = readerKeys[provider]
                    ? 'Ключ сохранён на устройстве'
                    : 'Ключ не добавлен';
            };
            async function change(remove) {
                if (!remove && !key.value.trim()) return toast('Вставьте ключ.');
                const { readerKeys = {} } = await chrome.storage.local.get('readerKeys');
                if (remove) delete readerKeys[provider];
                else readerKeys[provider] = key.value.trim();
                await chrome.storage.local.set({ readerKeys });
                key.value = '';
                info();
            }
            const controls = el('div', '', 'controls');
            controls.append(
                button('Сохранить', () => change(false), 'soft'),
                button('Удалить', () => change(true), 'muted'),
            );
            page.append(field(providers[provider], key), status, controls);
            info();
        }
        page.append(
            el('hr'),
            el('small', chrome.runtime.getManifest().name + ' · ' + chrome.runtime.getManifest().version),
        );
    }
    return { profiles, settings };
}
