import {
    screens,
    el,
    button,
    input,
    field,
    select,
    languages,
    providers,
    defaults,
} from './readerSettings.js';
import { write, msg } from './readingLocale.js';
import { legacyReaderProfiles } from './readerTarget.js';
import { startReading } from './readingHome.js';
import { renderPhrase } from './phrasePanel.js';
import { recentScreen } from './readerRecent.js';
import { dictionary } from './readerDictionary.js';

const $ = (id) => document.getElementById(id);
const state = structuredClone(defaults);
const session = { connected: false };
let revision = 0,
    snapshot = {},
    authPending = false,
    feedback;
let dict;
const profile = () => state.profiles[state.active];
function useAlignment() {
    const { services } = profile();
    return services.length > 0 && services.length <= 4 && services.every(([, p]) => p === 'openai');
}
const media = matchMedia('(prefers-color-scheme: dark)');
function theme() {
    document.documentElement.dataset.theme =
        state.theme === 'system' ? (media.matches ? 'dark' : 'light') : state.theme;
}
media.addEventListener('change', theme);
function header() {
    const labels = [...new Set(profile().services.map(([code]) => code.toUpperCase()))];
    $('profiles').querySelector('span').textContent =
        profile().name + (labels.length ? ' · ' + labels.join(', ') : '');
    $('profiles').title = 'Профили и переводчики';
    $('account').textContent = session.connected ? '2000nl ✓' : 'Войти в 2000nl';
    $('recent').hidden = !session.connected;
    $('account').disabled = authPending;
    $('account').title = session.connected ? 'Подключение и настройки' : 'Подключить словарь';
    theme();
}
async function persist() {
    header();
    await chrome.storage.local.set({ readerPreferences: state });
}
function toast(text, err = false) {
    clearTimeout(feedback);
    write($('status'), text);
    $('status').className = err ? 'error' : '';
    if (text)
        feedback = setTimeout(
            () => {
                $('status').textContent = '';
            },
            err ? 12000 : 6000,
        );
}
function command(action, fields = {}) {
    return chrome.runtime
        .sendMessage({ version: 1, action, ...fields })
        .catch(() => ({ success: false, error: 'network' }));
}
function reader(action, fields) {
    return new Promise((resolve) => {
        const port = chrome.runtime.connect({ name: 'pontix-reader-v1' });
        const timer = setTimeout(() => {
            port.disconnect();
            resolve({ success: false, error: 'timeout' });
        }, 60000);
        port.onMessage.addListener((reply) => {
            clearTimeout(timer);
            resolve(reply);
            port.disconnect();
        });
        port.onDisconnect.addListener(() => {
            void chrome.runtime.lastError;
            clearTimeout(timer);
            resolve({ success: false, error: 'network' });
        });
        port.postMessage({ version: 1, action, ...fields });
    });
}
function explain(r) {
    if (r.status === 401 && r.error === 'translation_failed')
        return 'Сервис отклонил ключ. Проверьте его в настройках.';
    if (
        r.status === 401 ||
        [
            'missing_2000nl_session',
            'invalid_grant',
            'missing_refresh_token',
            '2000nl_session_changed',
        ].includes(r.error)
    ) {
        session.connected = false;
        session.user = null;
        header();
        return 'Войдите в 2000nl заново.';
    }
    const errors = {
        existing_entry: 'Такая статья или словоформа уже есть. Выберите значение ниже.',
        duplicate_user_entry: 'Статья уже существует. Проверьте найденные значения.',
        stale_selection: 'Страница изменилась. Выделите текст ещё раз.',
        missing_key: 'Добавьте личный ключ в настройках.',
        too_long: 'MyMemory поддерживает до 500 байт. Выберите более короткий отрывок.',
        same_language: 'Язык перевода совпадает с оригиналом. Попробуйте словарь.',
        invalid_alignment: 'Не удалось связать слова с переводом. Попробуйте ещё раз.',
        no_translation: 'Сервис не вернул перевод.',
        choose_list: 'Выберите конкретную личную коллекцию.',
        collection_unavailable: 'Коллекция недоступна. Повторите поиск.',
        entry_unavailable: 'Не удалось подтвердить точную статью. Повторите поиск.',
        collected_not_started: 'Слово в коллекции. Статус обучения нужно проверить.',
        created_not_collected: 'Статья создана. Проверьте её и добавьте в коллекцию отдельно.',
        personal_meaning_allowance_exhausted: 'Лимит личного словаря исчерпан.',
        generated_entry_provider_not_configured:
            'Генерация в 2000nl недоступна. Можно написать статью вручную.',
        busy: 'Уже выполняется сохранение. Дождитесь ответа.',
        invalid_command: 'Не удалось подтвердить данные. Выделите слово ещё раз.',
        network: 'Нет подтверждения от сервиса. Проверьте соединение и результат перед повтором.',
        timeout: 'Ответ задержался. Перед повтором проверьте словарь.',
        refresh_entry: 'Данные изменились. Проверьте состояние статьи.',
        translation_disabled: 'Включите переводы в вашем аккаунте 2000nl.',
    };
    return (
        errors[r.error] ||
        {
            403: 'Нет доступа к этой функции или неверный ключ.',
            429: 'Лимит запросов. Попробуйте позже или выберите другой сервис.',
        }[r.status] ||
        'Не удалось получить ответ от сервиса.'
    );
}
function open(title, back = home) {
    $('reading').hidden = true;
    $('sheet').hidden = false;
    const b = button(msg('←  Назад'), back, 'back');
    $('sheet').replaceChildren(b, el('h2', title));
    document.querySelector('main').scrollTop = 0;
    b.focus();
    return $('sheet');
}
function home() {
    $('sheet').hidden = true;
    $('sheet').replaceChildren();
    $('reading').hidden = false;
    document.querySelector('main').scrollTop = 0;
}
function origin() {
    try {
        const u = new URL(snapshot.url);
        return /^https?:$/.test(u.protocol) ? u.origin : '';
    } catch {
        return '';
    }
}
function consentKey() {
    return JSON.stringify([
        useAlignment() ? 'aligned-v1' : state.source,
        profile().services,
        !!session.connected,
        session.user?.id || null,
    ]);
}
function enabled() {
    return !!origin() && state.sites[origin()] === consentKey();
}
function grant() {
    const site = origin();
    if (!site) return toast('Выделите фрагмент на сайте, чтобы настроить разрешение.');
    if (enabled()) {
        delete state.sites[site];
        persist();
        home();
        update();
        toast('Автоматический разбор выключен.');
        return;
    }
    const id = consentKey();
    const page = open('Разбирать при выделении?');
    page.append(
        el('h3', site),
        el(
            'p',
            'Пока панель открыта, выделение будет отправляться в эти сервисы. При смене состава профиля или аккаунта потребуется новое разрешение.',
        ),
    );
    if (useAlignment()) {
        page.append(
            el(
                'p',
                'OpenAI получит выделение и предложение для перевода и подсказок к словам. Расходы зависят от объёма ответа.',
                'muted',
            ),
        );
    } else {
        for (const [code, provider] of profile().services) {
            page.append(
                el(
                    'p',
                    providers[provider] +
                        ' · ' +
                        code.toUpperCase() +
                        ' — ' +
                        (['memory', 'google'].includes(provider)
                            ? 'только выделение'
                            : 'выделение и предложение'),
                    'muted',
                ),
            );
        }
    }
    if (session.connected && !useAlignment())
        page.append(el('p', 'Словарь 2000nl — выделение и предложение.', 'muted'));
    page.append(
        el(
            'p',
            'Не разрешайте автоперевод для личных документов или переписки. Возможны расходы по тарифу выбранного сервиса.',
            'muted',
        ),
        el('hr'),
        button(
            'Разрешить на этом сайте',
            async () => {
                if (origin() !== site || consentKey() !== id) return home();
                state.sites[site] = id;
                await persist();
                home();
                update();
            },
            'primary',
            'allow-site',
        ),
        button('По нажатию', home),
    );
}
async function auth() {
    if (authPending) return;
    const leaving = session.connected;
    authPending = true;
    revision++;
    header();
    home();
    toast(leaving ? 'Отключаем…' : 'Подтвердите доступ в окне 2000nl.');
    dict?.clear();
    const res = await command(leaving ? 'disconnect2000nl' : 'connect2000nl');
    const status = await command('get2000nlSession');
    Object.assign(session, { user: null, connected: false }, status?.session);
    authPending = false;
    header();
    update();
    if (!res.success)
        toast(
            leaving
                ? 'Сессия на устройстве закрыта. Сервер не подтвердил отзыв.'
                : 'Вход не завершён. Используйте профиль Chrome с тестовой сборкой и подтвердите доступ.',
            true,
        );
    else toast(session.connected ? 'Словарь подключён.' : '2000nl отключён.');
}
const views = screens({ state, session, open, home, persist, toast, auth, grant, enabled, origin, update });
function lang() {
    if (state.source !== 'auto') return state.source;
    const hint = snapshot.sourceBinding?.source?.languageCode?.split('-')[0];
    return languages[hint] ? hint : 'nl';
}
function manual() {
    const page = open('Ввести текст');
    const area = input('Слово, выражение или предложение', '', 2000, 'textarea');
    page.append(
        el(
            'p',
            'Если читалка скрывает выделение, вставьте его сюда. Для ручного текста доступны перевод и поиск без записи источника.',
            'muted',
        ),
        field('Текст', area),
        button(
            'Разобрать',
            () => {
                if (!area.value.trim()) return;
                snapshot = { selectedText: area.value.trim(), manual: true };
                home();
                update();
                if (!useAlignment()) run();
            },
            'primary',
        ),
    );
    area.focus();
}
const wordRx = /[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu;
function tokens(parent, text, language, translated = false) {
    let last = 0;
    for (const match of text.matchAll(wordRx)) {
        parent.append(text.slice(last, match.index));
        const b = button(
            match[0],
            () => {
                document.querySelectorAll('.word.chosen').forEach((e) => e.classList.remove('chosen'));
                b.classList.add('chosen');
                dict.lookup(match[0], language, {
                    child: true,
                    context: translated ? text.slice(0, 4000) : snapshot.sentence || text,
                });
            },
            'word',
        );
        b.title = 'Найти в словаре · ' + language.toUpperCase();
        parent.append(b);
        last = match.index + match[0].length;
    }
    parent.append(text.slice(last));
}
function drawText() {
    const text = snapshot.selectedText;
    $('selection').replaceChildren();
    tokens($('selection'), text, lang());
    const sentence = snapshot.sentence;
    $('sentence').replaceChildren();
    if (snapshot.explicitExcerpt)
        $('sentence').append(el('small', 'Фрагмент из меню Chrome · без соседнего текста'));
    if (sentence && sentence !== text) {
        const index = sentence.indexOf(text);
        const offset = sentence.lastIndexOf(text) !== index ? snapshot.sourceBinding?.charStart : index;
        if (
            Number.isInteger(offset) &&
            offset >= 0 &&
            sentence.slice(offset, offset + text.length) === text
        ) {
            const highlight = el('mark');
            tokens($('sentence'), sentence.slice(0, offset), lang());
            tokens(highlight, text, lang());
            $('sentence').append(highlight);
            tokens($('sentence'), sentence.slice(offset + text.length), lang());
        } else tokens($('sentence'), sentence, lang());
    }
}
function lookup() {
    document.querySelectorAll('.word.chosen').forEach((e) => e.classList.remove('chosen'));
    const term = snapshot.selectedText?.replace(/^[\s«“”"‘’(]+|[\s»“”"‘’).,;:!?]+$/gu, '');
    if (term) dict.lookup(term, lang(), { context: snapshot.sentence || snapshot.selectedText });
}
async function translation(host, provider, target, rev, question) {
    const text = snapshot.selectedText;
    const context = snapshot.sentence || text;
    const languageCode = lang();
    host.replaceChildren(el('small', providers[provider] + ' · Переводим…'));
    let r;
    if (provider === 'platform') {
        if (!session.connected) {
            host.replaceChildren(button('Войти для перевода 2000nl', auth, 'muted'));
            return;
        }
        for (let i = 0; i < 5; i++) {
            r = await command('platformTextTranslation', {
                text,
                sourceLanguageCode: languageCode,
                targetLanguageCode: target,
                contextText: context,
            });
            if (rev !== revision) return;
            if (r.result?.status !== 'pending') break;
            await new Promise((resolve) =>
                setTimeout(resolve, Math.min(6000, Math.max(500, r.result.retryAfterMs))),
            );
            if (rev !== revision) return;
        }
    } else {
        r = await reader('translate', {
            text,
            languageCode,
            target,
            provider,
            ...(['openai', 'deepl'].includes(provider) && { context }),
            ...(question && { question }),
        });
    }
    if (rev !== revision || !host.isConnected) return;
    host.replaceChildren();
    if (!r.success || !r.result?.translatedText) {
        host.append(
            el('small', providers[provider]),
            el(
                'p',
                r.result?.status === 'pending' ? 'Перевод готовится. Попробуйте чуть позже.' : explain(r),
                'error',
            ),
            button('Повторить', () => translation(host, provider, target, rev, question), 'muted'),
        );
        return;
    }
    const row = el('div', '', 'translated');
    row.dir = 'auto';
    row.lang = target;
    if (question) row.textContent = r.result.translatedText;
    else tokens(row, r.result.translatedText, target, true);
    host.append(row, el('small', providers[provider]));
    if (r.result.translatorComment) host.append(el('p', r.result.translatorComment, 'muted'));
    if (r.result.literalTranslatedText && r.result.literalTranslatedText !== r.result.translatedText) {
        const d = el('details');
        d.append(el('summary', 'Дословно'), el('p', r.result.literalTranslatedText));
        host.append(d);
    }
}
async function alignedTranslation(rev) {
    const text = snapshot.selectedText;
    let context = snapshot.sentence || text;
    let start = snapshot.sourceBinding?.charStart;
    if (!Number.isInteger(start) || start < 0 || context.slice(start, start + text.length) !== text) {
        start = context.indexOf(text);
        // Never guess the occurrence of a repeated word.
        if (start < 0 || context.lastIndexOf(text) !== start) {
            context = text;
            start = 0;
        }
    }
    const host = $('translations'),
        tools = $('tools');
    const pending = el('small', 'Переводим…');
    host.replaceChildren(pending);
    tools.replaceChildren();
    const response = await reader('phrase', {
        text,
        context,
        start,
        targets: profile().services.map(([target]) => target),
    });
    if (rev !== revision || !pending.isConnected) return;
    if (!response.success) {
        host.replaceChildren(el('p', explain(response), 'error'), button('Повторить', run, 'soft'));
        return;
    }
    renderPhrase({
        host,
        heading: $('selection'),
        tools,
        text,
        context,
        result: response.result,
        clear: () => dict.clear(),
        lookup: session.connected
            ? (term, language, contextText) => dict.lookup(term, language, { context: contextText })
            : null,
    });
}
function run() {
    if (!snapshot.selectedText || authPending) return;
    const rev = revision;
    if (useAlignment()) return alignedTranslation(rev);
    const panel = $('translations');
    panel.replaceChildren();
    const grouped = new Map();
    for (const [target, provider] of profile().services) {
        if (!grouped.has(target)) grouped.set(target, []);
        grouped.get(target).push(provider);
    }
    for (const [target, [main, ...extra]] of grouped) {
        const block = el('section', '', 'translation'),
            body = el('div'),
            first = el('div');
        body.append(first);
        block.append(el('span', target.toUpperCase(), 'tag'), body);
        panel.append(block);
        translation(first, main, target, rev);
        if (extra.length) {
            const d = el('details');
            d.append(el('summary', 'Ещё ' + extra.length + (extra.length === 1 ? ' перевод' : ' перевода')));
            d.addEventListener('toggle', () => {
                if (!d.open || d.dataset.loaded || rev !== revision) return;
                d.dataset.loaded = '1';
                for (const provider of extra) {
                    const alt = el('div');
                    d.append(alt);
                    translation(alt, provider, target, rev);
                }
            });
            body.append(d);
        }
    }
    if (session.connected || !grouped.size) lookup();
    $('run').textContent = 'Обновить';
}
function update() {
    const rev = ++revision;
    $('account').hidden = !session.connected && !snapshot.selectedText;
    const toolbar = $('toolbar');
    toolbar.replaceChildren();
    toolbar.hidden = useAlignment() && !origin();
    const source = select({ auto: 'По странице', ...languages }, state.source, 'Язык оригинала');
    source.id = 'source-language';
    source.className = 'minimal';
    source.onchange = async () => {
        state.source = source.value;
        await persist();
        update();
    };
    if (!useAlignment()) toolbar.append(source);
    if (snapshot.selectedText && origin()) {
        const label = useAlignment()
            ? enabled()
                ? 'Отключить перевод на сайте'
                : 'Переводить при выделении…'
            : enabled()
              ? 'Авто ✓'
              : 'Авто на сайте';
        toolbar.append(button(label, grant, 'muted', 'auto-site'));
    } else toolbar.append(el('span', 'Язык текста', 'muted'));
    $('empty').hidden = !!snapshot.selectedText;
    $('active').hidden = !snapshot.selectedText;
    for (const id of ['empty', 'selection', 'sentence', 'translations', 'dictionary', 'questions', 'tools'])
        $(id).replaceChildren();
    dict = dictionary({
        command,
        reader,
        session,
        explain,
        alive: () => rev === revision,
        source: () => snapshot.sourceBinding,
        toast,
        login: auth,
        restore: lookup,
    });
    if (!snapshot.selectedText) {
        if (snapshot.error)
            $('empty').append(el('p', 'Слишком длинное выделение. Выберите до 25 слов.', 'error'));
        $('empty').append(
            el('h2', 'Выделите слово или фразу'),
            el(
                'p',
                'Оставьте панель открытой. Нажмите на слово в исходной фразе или переводе, чтобы проверить его в словаре.',
            ),
            el(
                'p',
                'Обновите открытые до установки страницы. В читалке можно нажать правой кнопкой на выделение и выбрать «Разобрать в Pontix».',
                'muted',
            ),
            el('hr'),
            el('span', profile().name.toUpperCase(), 'tag'),
        );
        for (const [target, p] of profile().services)
            $('empty').append(el('p', target.toUpperCase() + '   ·   ' + providers[p]));
        $('empty').append(button('Настроить профиль  ›', views.profiles, 'muted'));
        if (!session.connected)
            $('empty').append(
                el('hr'),
                button('Войти в 2000nl', auth, 'primary', 'connect-sign-in'),
                el('p', 'Для словаря и сохранения в личные коллекции.', 'muted'),
            );
        return;
    }
    if (useAlignment()) {
        $('selection').textContent = snapshot.selectedText;
        if (enabled() && !$('reading').hidden) run();
        else
            $('tools').append(
                el(
                    'small',
                    'OpenAI получит выделение и предложение. Перевод и подсказки оплачиваются по вашему тарифу.',
                ),
                button('Перевести', run, 'primary', 'run'),
            );
        return;
    }
    drawText();
    const runBtn = button(profile().services.length ? 'Перевести' : 'Разобрать', run, 'primary', 'run');
    const tools = $('tools');
    tools.append(runBtn, button('Словарь', lookup, 'soft', 'connect-lookup'));
    const about = el(
        'small',
        [...new Set(profile().services.map(([, p]) => providers[p]))].join(' · ') +
            (session.connected && profile().services.length ? ' · словарь 2000nl' : ''),
    );
    if (about.textContent) tools.append(about);
    if (snapshot.explicitExcerpt)
        tools.append(el('small', 'Нажмите «' + runBtn.textContent + '», чтобы отправить фрагмент.'));
    const questions = el('details');
    const q = input('Уточнить по выделенному фрагменту', '', 500, 'textarea');
    const answer = el('div');
    questions.append(
        el('summary', 'Задать вопрос по тексту'),
        el('p', 'OpenAI получит выделение, предложение и вопрос. Нужен ваш ключ в настройках.', 'muted'),
        field('Вопрос', q),
        button(
            'Спросить',
            () => {
                if (q.value.trim()) translation(answer, 'openai', 'ru', rev, q.value.trim());
            },
            'soft',
        ),
        answer,
    );
    $('questions').append(questions);
    if (enabled() && !$('reading').hidden) run();
}
async function start() {
    $('build-label').textContent = chrome.runtime.getManifest().version;
    const [prefs, result] = await Promise.all([
        legacyReaderProfiles ? chrome.storage.local.get('readerPreferences') : {},
        command('get2000nlSession'),
    ]);
    if (prefs.readerPreferences?.profiles?.length) Object.assign(state, prefs.readerPreferences);
    Object.assign(session, result?.session);
    // Recover readers stranded by the retired profile switch without deleting
    // stored profiles. Never carry grants across translation recipients.
    const existing = prefs.readerPreferences;
    const customized =
        existing?.profiles?.length &&
        (existing.active !== 0 || JSON.stringify(existing.profiles) !== JSON.stringify(defaults.profiles));
    if (
        customized &&
        existing.readingHome !== true &&
        (session.connected || existing.readingHome === false)
    ) {
        state.readingHome = true;
        state.sites = {};
        await chrome.storage.local.set({ readerPreferences: state });
    }
    if (!customized || state.readingHome === true)
        return startReading({ command, reader, session, open, home, state, theme, toast });
    $('profiles').onclick = views.profiles;
    $('settings').onclick = views.settings;
    $('account').onclick = () => (session.connected ? views.settings() : auth());
    $('home').onclick = home;
    $('manual').onclick = manual;
    $('recent').onclick = () => recentScreen({ session, open, command, reader, lang, explain });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') home();
    });
    header();
    update();
    await observePanelSelections(chrome, (s) => {
        snapshot = s;
        if (s.explicitExcerpt) home();
        toast('');
        update();
        if (!$('reading').hidden) document.querySelector('main').scrollTop = 0;
    });
}
window.addEventListener(
    'DOMContentLoaded',
    () => start().catch(() => toast('Не удалось запустить панель. Обновите расширение.', true)),
    { once: true },
);
