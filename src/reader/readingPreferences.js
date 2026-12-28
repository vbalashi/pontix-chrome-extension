import { button, el, select } from './readerSettings.js';
import { locales, msg, uiLocale } from './readingLocale.js';
import { themePicker } from './readingControls.js';

export function renderPreferences(menu, { favorites, connected, state, changeTheme, changeLocale, manageLanguages, signIn, signOut }) {
    const languages = button('', manageLanguages, 'pref-languages', 'my-languages');
    const codes = favorites.slice(0, 3).join(' · ').toUpperCase();
    languages.append(el('span', msg('Языки перевода')), el('span', codes +
        (favorites.length > 3 ? ' +' + (favorites.length - 3) : '') + '  ›', 'pref-value'));

    const row = el('label', '', 'pref-locale');
    const picker = select(locales, uiLocale(), msg('Язык интерфейса'));
    picker.id = 'ui-language';
    picker.onchange = () => changeLocale(picker.value);
    row.append(el('span', msg('Язык интерфейса')), picker);

    const account = el('div', '', 'pref-account');
    const brand = el('span', '2000', 'sense-brand');
    brand.append(el('span', 'nl'));
    const action = connected ? button(msg('Выйти'), signOut, '', 'account-logout')
        : button(msg('Войти'), signIn, '', 'account-login');
    account.append(brand, action);
    menu.append(el('h2', msg('Настройки')), languages, row, themePicker(state, changeTheme), account);
}
