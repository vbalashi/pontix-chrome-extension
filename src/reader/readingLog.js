import { el, button } from './readerSettings.js';
import { attribute, msg, write } from './readingLocale.js';

export function observeLog(reader) {
    const chip = button('● LOG', () => {
        if (!section?.isConnected) document.getElementById('settings').click();
        section?.scrollIntoView({ block: 'nearest' });
        section?.querySelector('button')?.focus();
    }, 'log-chip');
    chip.hidden = true;
    attribute(chip, 'title', msg('Идёт запись диагностики'));
    attribute(chip, 'aria-label', msg('Идёт запись диагностики'));
    document.getElementById('settings').before(chip);
    let section, count, toggle, clear, list, status, failure;
    let enabled = false, entries = [], revision = 0;
    function draw() {
        chip.hidden = !enabled;
        if (!section) return;
        write(status, enabled ? msg('Идёт запись диагностики') : msg('Запись выключена'));
        write(count, msg('Записей — {0} из 500', entries.length));
        write(toggle, enabled ? msg('Остановить запись') : msg('Начать запись'));
        clear.disabled = !entries.length;
        list.hidden = !entries.length;
        if (list.open) showEntries();
        else list.querySelector('pre').textContent = '';
    }
    function showEntries() {
        list.querySelector('pre').textContent = [...entries].reverse().map(e =>
            [new Date(e.at).toISOString(), e.action, e.outcome, e.status, e.reason, e.ms + ' ms', e.requestId]
                .filter(Boolean).join(' ')).join('\n\n');
    }
    function apply(value) {
        revision++;
        enabled = value?.enabled === true;
        entries = value?.entries || [];
        draw();
    }
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.pontixRequestLog) apply(changes.pontixRequestLog.newValue);
    });
    chrome.storage.local.get('pontixRequestLog').then(result => {
        if (!revision) apply(result.pontixRequestLog);
    }).catch(() => {});
    async function control(operation) {
        const reply = await reader('diagnosticLog', { operation });
        failure.hidden = !!reply.success;
    }
    return () => {
        section = el('section', '', 'pref-log');
        status = el('div');
        count = el('small');
        toggle = button('', () => control(enabled ? 'stop' : 'start'), 'soft log-toggle');
        clear = button(msg('Очистить журнал'), () => control('clear'), 'log-clear');
        list = el('details');
        list.append(el('summary', msg('Показать журнал')), el('pre'));
        list.ontoggle = () => { if (list.open) showEntries(); else list.querySelector("pre").textContent = ""; };
        failure = el('small', msg('Не удалось изменить журнал. Попробуйте ещё раз.'));
        failure.hidden = true;
        section.append(el('strong', msg('Диагностика')), status, count,
            el('p', msg('На этом устройстве сохраняются время, тип и результат запроса, длительность и номер запроса, если он есть. Без текста и адресов страниц. Старые записи заменяются новыми.')),
            toggle, clear, failure, list);
        draw();
        return section;
    };
}
