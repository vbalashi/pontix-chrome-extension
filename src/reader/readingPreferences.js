import { button, el, select } from './readerSettings.js';
import { locales, msg, uiLocale } from './readingLocale.js';
import { themePicker } from './readingControls.js';
import { accessProblem } from './readingPremium.js';

function accountDetails({ connected, user, manifest, access, signIn, signOut, openBilling, retry, alignmentWordLimit }) {
    const section = el('section', '', 'pref-account');
    const heading = el('div', '', 'pref-account-heading');
    const brand = el('span', '2000', 'sense-brand');
    brand.append(el('span', 'nl'));
    heading.append(brand);
    if (connected) heading.append(button(msg('Выйти'), signOut, '', 'account-logout'));
    section.append(heading);
    if (connected) {
        const identity = el('div', user?.email || user?.id || msg('Адрес почты недоступен'), 'pref-identity');
        identity.dir = 'auto';
        section.append(identity);
    }
    const server = manifest?.host_permissions?.[0];
    if (server) section.append(el('small', new URL(server).host, 'pref-server'));
    if (!connected) {
        section.append(
            el('p', msg('С Premium ИИ переводит слово с учётом предложения и объясняет его значение.')),
            button(msg('Войти в 2000nl'), signIn, '', 'account-login'),
        );
    } else if (!access.success) {
        section.append(el('p', accessProblem(access)), button(msg('Проверить ещё раз'), retry, 'pref-retry'));
    } else if (access.result.contextTranslation === 'allowed') {
        if (access.result.commercialEnabled) brand.append(' Premium');
        if (alignmentWordLimit) section.append(el('small', msg('Подсветка · до {0} слов', alignmentWordLimit), 'pref-server'));
    } else {
        brand.append(' Free');
        section.append(
            el('p', msg('Если у вас есть Premium, сравните адрес почты здесь и на сайте 2000nl.')),
            button(msg('Как подключить Premium'), openBilling, 'pref-billing'),
        );
    }
    return section;
}

export function renderPreferences(menu, options) {
    const { favorites, state, changeTheme, changeLocale, manageLanguages, close } = options;
    const back = button(msg('К чтению'), () => {
        close();
        document.getElementById('settings').focus({ preventScroll: true });
    }, 'pref-back');
    const languages = button('', manageLanguages, 'pref-languages', 'my-languages');
    const codes = favorites.slice(0, 3).join(' · ').toUpperCase();
    languages.append(el('span', msg('Языки перевода')), el('span', codes +
        (favorites.length > 3 ? ' +' + (favorites.length - 3) : '') + '  ›', 'pref-value'));

    const row = el('label', '', 'pref-locale');
    const picker = select(locales, uiLocale(), msg('Язык интерфейса'));
    picker.id = 'ui-language';
    picker.onchange = () => changeLocale(picker.value);
    row.append(el('span', msg('Язык интерфейса')), picker);

    const about = el('section', '', 'pref-about');
    about.append(el('span', msg('О расширении')), el('p', msg('Pontix · версия {0}', options.manifest?.version)));
    menu.append(back, el('h2', msg('Настройки')), accountDetails(options), languages, row, themePicker(state, changeTheme), about);
    if (options.log) menu.append(options.log());
    menu.scrollTop = 0;
    back.focus({ preventScroll: true });
}
