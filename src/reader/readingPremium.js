import { button, el } from './readerSettings.js';
import { attribute, msg } from './readingLocale.js';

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
    if (connected && !access.success) {
        box.append(el('p', accessProblem(access)), button(msg('Проверить ещё раз'), retry, '', 'retry-access'));
        return box;
    }
    const heading = el('div', '', 'offer-heading');
    const example = el('div', '', 'reading-info offer-example');
    example.id = 'premium-example';
    example.hidden = true;
    example.append(el('p', msg('В Premium ИИ смотрит на предложение, чтобы выбрать значение слова.')));
    for (const [before, after, meaning] of [
        ['op een ', ' in het park', msg('скамейка')],
        ['geld bij de ', '', msg('банк')],
    ]) {
        const source = el('i');
        source.lang = 'nl';
        source.append(before, el('strong', 'bank'), after);
        const row = el('p');
        row.append(source, ' — ', el('strong', meaning));
        example.append(row);
    }
    const toggle = button('i', () => {
        example.hidden = !example.hidden;
        toggle.setAttribute('aria-expanded', String(!example.hidden));
        attribute(toggle, 'aria-label', example.hidden ? msg('Как работает контекст') : msg('Закрыть'));
    }, 'info-button');
    attribute(toggle, 'aria-label', msg('Как работает контекст'));
    toggle.setAttribute('aria-controls', example.id);
    toggle.setAttribute('aria-expanded', 'false');
    heading.append(
        connected
            ? button(msg('О 2000nl Premium'), openBilling, '', 'open-billing')
            : button(msg('Войти в 2000nl'), signIn, '', 'explain-selection'),
        toggle,
    );
    box.append(heading, example);
    return box;
}
