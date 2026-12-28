import { messages } from './readingMessages.js';

export const locales = { ru: 'Русский', en: 'English', nl: 'Nederlands' };
let locale = 'ru';
export const uiLocale = () => locale;
const resolve = (label) => typeof label === 'function' ? label() : label;

// Only explicitly marked interface strings are live. Book text, dictionary
// content and model responses never pass through a string matcher.
export function msg(key, ...values) {
    return () => {
        const pair = messages[key];
        const template = locale === 'ru' ? key : pair?.[locale === 'en' ? 0 : 1] ?? key;
        return template.replace(/\{(\d+)\}/g, (_, i) => resolve(values[i]));
    };
}

const labels = new WeakMap();
export function textNode(value) {
    const node = document.createTextNode(resolve(value));
    if (typeof value === 'function') labels.set(node, () => { node.data = value(); });
    return node;
}
export function write(node, value) {
    node.replaceChildren(textNode(value));
}
export function attribute(node, name, value) {
    const attributes = labels.get(node) || new Map();
    attributes.set(name, value);
    labels.set(node, attributes);
    node.setAttribute(name, resolve(value));
}
export function refreshLocale(root) {
    const walker = document.createTreeWalker(root);
    for (let node = root; node; node = walker.nextNode()) {
        const update = labels.get(node);
        if (typeof update === 'function') update();
        else if (update) for (const [name, value] of update) node.setAttribute(name, resolve(value));
    }
}
export function setLocale(code) {
    locale = Object.hasOwn(locales, code) ? code : 'ru';
    document.documentElement.lang = locale;
    refreshLocale(document.body);
}
