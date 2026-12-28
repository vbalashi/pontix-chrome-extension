import { msg, write, attribute } from './readingLocale.js';
import { button, el } from './readerSettings.js';
import { phraseInput } from './readingAccess.js';
import { putEmphasis } from './readingPresentation.js';

// A word inside a phrase has its own occurrence, even if the spelling repeats.
export function discussionInput(selection, child) {
    const input = phraseInput(selection);
    if (child === undefined) return input;
    const match = [...input.text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu)][child];
    if (!match) return null;
    return { ...input, start: input.start + match.index, text: match[0] };
}

function problem(reply) {
    if (reply?.status === 401 || reply?.error === '2000nl_session_changed') return msg('Войдите в 2000nl заново.');
    if (reply?.error === 'assistant_allowance_exhausted') return msg('Лимит ответов ИИ исчерпан.');
    if (reply?.status === 403) return msg('Ответы ИИ недоступны для этого аккаунта.');
    if (reply?.status === 429) return msg('Слишком много вопросов. Попробуйте чуть позже.');
    if (reply?.status === 422) return msg('Задайте вопрос о выделенном тексте.');
    if (reply?.status === 404) return msg('Уточнения пока недоступны.');
    return msg('Не удалось получить ответ. Можно отправить вопрос ещё раз.');
}

// Keep only open-session state. Attaching or expanding the composer never sends data.
export function attachDiscussion({ row, host = row, chats, selection, child, ownerId, reader, current, explanation }) {
    if (!row || host.querySelector('.reader-chat')) return;
    const target = row.dataset.target;
    const translation = row.querySelector('.translated')?.textContent?.trim();
    const input = discussionInput(selection, child);
    if (!translation || !input || !ownerId) return;
    const key = [ownerId, target, input.start, input.text.length].join(':');
    let state = chats.get(key);
    if (!state) {
        state = { draft: '', turns: [], expanded: false, pending: false, error: '' };
        if (chats.size >= 24) chats.delete(chats.keys().next().value);
        chats.set(key, state);
    }
    const root = el('section', '', 'reader-chat');
    const toggle = button('', () => {
        state.expanded = !state.expanded;
        expand();
        if (state.expanded) {
            resize();
            log.scrollTop = log.scrollHeight;
            focus();
        }
    }, 'ask-toggle');
    const box = el('div', '', 'ask-box');
    const log = el('div', '', 'ask-log');
    log.setAttribute('role', 'log');
    attribute(log, 'aria-label', msg('Уточнения к выделению'));
    const form = el('form', '', 'ask-form');
    const field = el('textarea');
    field.rows = 1;
    field.maxLength = 600;
    attribute(field, 'placeholder', msg('Что хотите уточнить?'));
    attribute(field, 'aria-label', msg('Вопрос о выделении'));
    field.autocomplete = 'off';
    field.dir = 'auto';
    field.value = state.draft;
    const send = el('button', '↑', 'ask-send');
    send.type = 'submit';
    attribute(send, 'title', msg('Отправить в ИИ через 2000nl вопрос, выделение с предложением, пояснение и до четырёх предыдущих вопросов с ответами'));
    attribute(send, 'aria-label', msg('Отправить вопрос'));
    const error = el('div', '', 'ask-error');
    error.setAttribute('role', 'alert');
    form.append(field, send);
    box.append(log, error, form);
    root.append(toggle, box);
    root.dataset.target = target;
    host.append(root);
    function expand() {
        toggle.setAttribute('aria-expanded', String(state.expanded));
        write(toggle, state.expanded ? msg('Свернуть диалог') : state.turns.length ? msg('Продолжить диалог') : msg('Уточнить у ИИ'));
        box.hidden = !state.expanded;
    }
    function focus() {
        field.focus({ preventScroll: true });
        form.scrollIntoView({ block: 'nearest' });
    }
    function resize() {
        field.style.height = 'auto';
        if (!box.hidden) field.style.height = Math.min(110, field.scrollHeight) + 'px';
        send.disabled = state.pending || !field.value.trim();
    }
    function draw() {
        expand();
        log.replaceChildren();
        const turns = state.turns.slice(-4);
        for (const { question, answer } of turns) {
            const q = el('div', question, 'ask-question');
            q.dir = 'auto';
            const a = el('div', '', 'ask-answer');
            a.lang = target;
            a.dir = 'auto';
            putEmphasis(a, answer, target);
            log.append(q, a);
        }
        if (state.pending) log.append(el('div', state.draft, 'ask-question'), el('div', msg('Отвечаю…'), 'muted'));
        write(error, state.error);
        field.readOnly = state.pending;
        field.value = state.pending ? '' : state.draft;
        attribute(field, 'placeholder', turns.length ? msg('Спросить подробнее…') : msg('Что хотите уточнить?'));
        resize();
        if (!box.hidden) log.scrollTop = log.scrollHeight;
    }
    field.oninput = () => {
        state.draft = field.value;
        resize();
    };
    field.onkeydown = (event) => {
        if (event.isComposing) return;
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            form.requestSubmit();
        }
    };
    root.onkeydown = (event) => {
        if (event.key === 'Escape' && state.expanded && !event.isComposing) {
            event.stopPropagation();
            state.expanded = false;
            expand();
            toggle.focus({ preventScroll: true });
        }
    };
    state.update = () => {
        if (!root.isConnected) return;
        const bounds = form.getBoundingClientRect();
        const following = !box.hidden && document.activeElement === field &&
            bounds.top < window.innerHeight && bounds.bottom > 0;
        draw();
        if (following) form.scrollIntoView({ block: 'nearest' });
    };
    form.onsubmit = async (event) => {
        event.preventDefault();
        const question = field.value.trim();
        if (!state.expanded || !question || question.length > 600 || state.pending || !form.isConnected || !current()) return;
        state.draft = question;
        state.pending = true;
        state.error = '';
        draw();
        focus();
        let reply;
        try {
            reply = await reader('readerDiscussion', {
                ownerId, ...input, target, translation: translation.slice(0, 4000),
                explanation: explanation?.trim().slice(0, 4000) || '',
                question, history: state.turns.slice(-4),
            });
        } catch { /* the typed question remains available for an explicit retry */ }
        state.pending = false;
        if (reply?.success && reply.result?.message) {
            state.turns = [...state.turns.slice(-3), { question, answer: reply.result.message }];
            state.draft = '';
        } else state.error = problem(reply);
        // A pending answer can belong to a collapsed or temporarily hidden view.
        // Never paint into another word or take focus away from the book.
        state.update();
    };
    draw();
}
