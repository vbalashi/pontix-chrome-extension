import { button, el } from './readerSettings.js';
import { attribute, msg, write } from './readingLocale.js';

export function openBilling() {
    return chrome.tabs.create({ url: 'https://app.2000nl.app/?destination=billing' });
}

export function accessProblem(reply) {
    if (reply?.status === 429) return msg('Слишком много запросов. Попробуйте позже.');
    if (reply?.status === 403) return msg('Подключите аккаунт заново.');
    return msg('Не удалось проверить подписку.');
}

// Only static copy is used in the example. Opening it never submits a selection.
export function premiumOffer({ connected, access, signIn, retry }) {
    const box = el('section', '', 'reader-offer');
    const heading = el('div', '', 'offer-heading');
    const brand = el('span', '2000', 'sense-brand');
    brand.append(el('span', 'nl'));
    heading.append(brand);
    box.append(heading);
    if (connected && !access.success) {
        box.append(el('p', accessProblem(access)), button(msg('Проверить ещё раз'), retry, '', 'retry-access'));
        return box;
    }
    heading.append(' Premium');
    const example = el('div', '', 'offer-example');
    const source = el('i', 'Ze ging op een bank in het park zitten.');
    source.lang = 'nl';
    example.append(source, el('div', msg('Она села на скамейку в парке.')));
    example.hidden = true;
    const toggle = button('ⓘ', () => {
        example.hidden = !example.hidden;
        toggle.setAttribute('aria-expanded', String(!example.hidden));
        attribute(toggle, 'aria-label', example.hidden ? msg('Как работает контекст') : msg('Закрыть'));
        write(toggle, example.hidden ? 'ⓘ' : '⊗');
    });
    attribute(toggle, 'aria-label', msg('Как работает контекст'));
    toggle.setAttribute('aria-expanded', 'false');
    heading.append(toggle);
    box.append(
        el('p', msg('ИИ учитывает всё предложение и может точнее перевести слово.')),
        example,
        connected
            ? button(msg('Как подключить Premium'), openBilling, '', 'open-billing')
            : button(msg('Войти в 2000nl'), signIn, '', 'explain-selection'),
    );
    return box;
}
