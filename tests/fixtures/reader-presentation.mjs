import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
const { window } = new JSDOM('<main></main>');
globalThis.document = window.document;
globalThis.NodeFilter = window.NodeFilter;
const host = document.querySelector('main');
const { paintSource, putEmphasis, markSelection, offerExpression, clauseSelection, decorateResults } =
    await import(pathToFileURL(path.resolve(process.argv[2], 'html/readingPresentation.js')));

const part = 'Max—dan houd';
const sentence = '☕️ 📖 ' + part + ' ik je voor de gek. ' + part + ' ik op.';
const start = sentence.lastIndexOf(part);
const input = { selectedText: part, sentence, sourceBinding: { charStart: start } };
assert.equal(clauseSelection(input).selectedText, 'dan houd ik op');
assert.equal(clauseSelection({ ...input, manual: true }), null);
assert.equal(clauseSelection({ ...input, sourceBinding: null }), null);
assert.equal(clauseSelection({ selectedText: 'het-boek', sentence: 'het-boek is hier.' }), null);
host.append(sentence.slice(0, start + 3), document.createTextNode(sentence.slice(start + 3)));
markSelection(host, input);
assert.equal(host.textContent, sentence);
assert.equal([...host.querySelectorAll('mark')].map((n) => n.textContent).join(''), part);
assert.equal(host.firstChild.data.length, start);
host.textContent = sentence;
markSelection(host, { ...input, sourceBinding: null });
assert.equal(host.querySelector('mark'), null);
const note = document.createElement('p');
note.className = 'reading-note';
host.replaceChildren(note);
putEmphasis(note, '**geen** <img src=x> «iemand voor … houden» «arbitrary … words» **broken');
assert.ok(!note.querySelector('img'));
assert.ok(note.textContent.endsWith('**broken'));
let requested;
offerExpression(host, 'dan houd ik u voor een leugenaar', (_, term) => {
    requested = term;
});
assert.equal(requested, undefined);
assert.equal(host.querySelectorAll('button').length, 1);
host.querySelector('button').click();
assert.equal(requested, 'iemand voor … houden');
paintSource(host, 'nl', { lemma: 'koffie', suggestedForm: true }, 'koffi');
assert.ok(host.textContent.includes('Возможная форма'));
paintSource(host, 'nl', { lemma: 'behoeven', partOfSpeech: 'verb' }, 'behoeft');
assert.ok(host.textContent.startsWith('Нидерландский · глагол'));
assert.equal(host.querySelector('.source-form').textContent, 'Инфинитив behoeven');
paintSource(host, 'nl', { lemma: 'verwerken', partOfSpeech: 'werkwoord' }, 'verwerken');
assert.equal(host.textContent, 'Нидерландский · глагол');
paintSource(host, 'nl', { lemma: 'gepleegd', partOfSpeech: 'unknown' }, 'gepleegd');
assert.equal(host.textContent, 'Нидерландский');
putEmphasis(note, 'В контексте verwerkt zijn dood означает «пережить его смерть».', 'ru');
assert.equal(note.querySelector('em').textContent, 'verwerkt zijn dood');
assert.equal(note.querySelector('strong').textContent, '«пережить его смерть»');
putEmphasis(note, 'Здесь **gepleegd** означает «совершил».', 'ru');
assert.equal(note.querySelector('em').textContent, 'gepleegd');
putEmphasis(note, 'In this context **book** is a noun.', 'en');
assert.equal(note.querySelector('em'), null);
const { selectionLanguage, sentenceSelection } = await import(
    pathToFileURL(path.resolve(process.argv[2], 'html/readingAccess.js'))
);
const original = { selectedText: 'forensisch onderzoek verricht', sentence: 'Er was uitvoerig forensisch onderzoek verricht.' };
const full = sentenceSelection(original, 'nl');
const uncertain = async () => ({ isReliable: false, languages: [{ language: 'und', percentage: 10 }] });
assert.equal(await selectionLanguage(full, uncertain), 'nl');
assert.equal(await selectionLanguage(original, uncertain), 'auto');
assert.equal(await selectionLanguage(full, async () => ({ isReliable: true, languages: [{ language:'de', percentage: 98 }] })), 'de');
assert.equal(await selectionLanguage(sentenceSelection(original, 'auto'), uncertain), 'auto');
host.innerHTML =
    '<section class="translation" data-target="ru"><span class="tag"></span><div><div class="translated">нужно</div></div></section>';
const literal = new Map([['ru', { result: { literalTranslatedText: 'требуется' } }]]);
decorateResults(host, ['ru'], { usual: 'нуждаться' }, literal);
assert.equal(host.querySelector('.tag').textContent, 'Здесь');
assert.equal(host.querySelector('.usual bdi').textContent, 'нуждаться');
assert.equal(host.querySelector('.literal bdi').textContent, 'требуется');
decorateResults(host, ['ru', 'en'], { usual: 'нужно' }, new Map());
assert.equal(host.querySelector('.tag').textContent, 'RU · Перевод');
assert.ok(!host.querySelector('.usual,.literal'));

// A native-language row explains the selected sense. Other rows remain translations.
const term = host.querySelector('.translated');
term.textContent = 'коса';
const explanation = document.createElement('p');
explanation.className = 'reading-note';
explanation.textContent = 'Узкая полоса суши.';
term.after(explanation);
decorateResults(host, ['ru'], { usual: 'коса' }, literal, 'ru', 'коса');
assert.equal(host.querySelector('.tag').textContent, 'Толкование');
assert.ok(term.hidden && explanation.classList.contains('definition-note'));
assert.ok(!host.querySelector('.usual,.literal,.meaning-unavailable'));
explanation.remove();
decorateResults(host, ['ru'], {}, literal, 'ru', 'коса');
assert.ok(host.querySelector('.meaning-unavailable'));
decorateResults(host, ['en', 'ru'], {}, literal, 'ru', 'коса', [{ target: 'ru', note: 'Узкая полоса суши.' }]);
assert.equal(host.querySelector('.meaning-fallback').textContent, 'Узкая полоса суши.');
term.textContent = 'узкая полоса суши';
decorateResults(host, ['en', 'ru'], {}, literal, 'ru', 'коса');
assert.ok(!term.hidden && !host.querySelector('.meaning-unavailable'));
assert.equal(host.querySelector('.tag').textContent, 'RU · Толкование');
host.querySelector('.translation').dataset.target = 'nl';
term.textContent = 'iets moeilijks leren accepteren';
decorateResults(host, ['nl', 'ru'], {}, new Map(), 'nl', 'verwerken');
assert.equal(host.querySelector('.tag').textContent, 'NL · Толкование');
decorateResults(host, ['nl'], {}, new Map(), 'de', 'verarbeiten');
assert.equal(host.querySelector('.tag').textContent, 'Здесь');

const { chooseMeaning } = await import(pathToFileURL(path.resolve(process.argv[2], 'html/readingLibrary.js')));
const queries = [];
let mode = 'verified';
const form = 'forensisch onderzoek verrichten';
const word = { languageCode: 'nl', headword: 'verrichten', partOfSpeech: 'verb', matchRelation: 'inflection' };
const options = {
    host, current: () => true, languageCode: 'nl', target: 'ru', onInfo: () => {},
    selection: { ...original, sourceBinding: {} },
    reader: async (action, args) => {
        queries.push(args.text);
        assert.equal(action, 'readingLookup');
        assert.equal(args.context, original.sentence);
        if (args.text === 'verricht') {
            if (mode === 'offline') return { success: false };
            if (mode === 'ambiguous') return { success: true, result: { items: [word, { ...word, partOfSpeech: 'noun' }] } };
            return { success: true, result: { items: [word] } };
        }
        if (args.text === form && mode === 'exists') return { success: true, result: { items: [
            { ...word, headword: form, matchRelation: 'exact', canCollect: true, entryId: 'record', label: 'проводить' },
        ] } };
        return { success: true, result: { items: [] } };
    },
};
await chooseMeaning(options);
assert.deepEqual(queries, [original.selectedText, 'verricht', form]);
assert.equal(host.querySelector('.sense-lemma').textContent, form);
assert.ok(host.querySelector('.sense-original'));
mode = 'exists';
await chooseMeaning(options);
assert.ok(host.querySelector('.sense-add') && !host.querySelector('.sense-prepare'));
mode = 'ambiguous';
await chooseMeaning(options);
assert.ok(!host.querySelector('.sense-lemma'));
mode = 'offline';
await chooseMeaning(options);
assert.ok(host.querySelector('.sense-retry') && !host.querySelector('.sense-prepare'));
queries.length = 0;
await chooseMeaning({ ...options, selection: { ...options.selection, manual: true } });
assert.deepEqual(queries, [original.selectedText]);
for (const state of ['premium_required', undefined, 'allowed']) {
    await chooseMeaning({ ...options, selection: { ...options.selection, manual: true }, draftAccess: () => state });
    assert.equal(!!host.querySelector('.sense-prepare'), state === 'allowed');
    assert.equal(host.textContent.includes('Premium'), state === 'premium_required');
    assert.equal(host.textContent.includes('временно недоступна'), !state);
}

const { discussionInput } = await import(pathToFileURL(path.resolve(process.argv[2], 'html/readingDiscussion.js')));
assert.deepEqual(discussionInput({ selectedText: 'ja ja', sentence: '📚 ja ja!' }, 1),
    { text: 'ja', context: '📚 ja ja!', start: 6 });
assert.equal(discussionInput({ selectedText: 'ja' }, 9), null);

const { repeatsPassage } = await import(pathToFileURL(path.resolve(process.argv[2], 'html/readingPresentation.js')));
const invite = 'Приходите на наше зимнее представление «Пим и Пом», нарисуйте человечка из попкорна вместе с Бобом Попкорном или узнайте, как программировать что-нибудь с помощью повседневных предметов.';
const variant = 'Загляните на наше зимнее представление «Пим и Пом», нарисуйте человечка из попкорна вместе с Бобом Попкорном или узнайте, как можно запрограммировать что-нибудь из повседневных предметов.';
assert.ok(repeatsPassage(invite, variant));
assert.ok(!repeatsPassage('принять решение', 'разрубить узел'));
assert.ok(!repeatsPassage('принять решение', 'не принять решение'));
assert.ok(repeatsPassage('Kom langs!', 'Kom langs.'));
const { setLocale } = await import(pathToFileURL(path.resolve(process.argv[2], 'html/readingLocale.js')));
const { messages } = await import(pathToFileURL(path.resolve(process.argv[2], 'html/readingMessages.js')));
for (const [key, values] of Object.entries(messages)) {
    assert.equal(values.length, 2);
    for (const translation of values) {
        assert.ok(translation.trim());
        assert.deepEqual((translation.match(/\{\d+\}/g) || []).sort(), (key.match(/\{\d+\}/g) || []).sort());
    }
}
host.innerHTML = '<section class="translation" data-target="ru"><span class="tag"></span><div><div class="translated"></div></div></section><section class="translation" data-target="nl"><span class="tag"></span><div><div class="translated"></div></div></section>';
const ru = host.firstChild, nl = host.lastChild;
ru.querySelector('.translated').textContent = invite;
nl.querySelector('.translated').textContent = 'Kom langs!';
decorateResults(host,['ru','nl'],{},new Map([['ru',{result:{literalTranslatedText:variant}}]]),'nl','Kom langs.');
assert.ok(!host.querySelector('.literal') && nl.hidden && !ru.hidden);
nl.querySelector('.translated').textContent = 'We nodigen je uit.';
decorateResults(host,['ru','nl'],{},new Map(),'nl','Kom langs.');
assert.ok(!nl.hidden);
setLocale('nl');
assert.equal(ru.querySelector('.tag').textContent, 'RU · Vertaling');
assert.equal(nl.querySelector('.tag').textContent, 'NL · Betekenis');
assert.equal(ru.querySelector('.translated').textContent, invite);
setLocale('ru');

const sentenceLine = document.createElement('div');
sentenceLine.className = 'reader-source';
ru.append(sentenceLine);
decorateResults(host, ['ru', 'nl'], {}, new Map(), 'nl', 'bank');
assert.equal(ru.querySelector('.tag').textContent, 'Здесь');
assert.equal(nl.querySelector('.tag').textContent, 'NL · Толкование');
for (const row of [ru, nl]) {
    row.dataset.provider = 'google';
    row.dataset.source = 'nl';
}
nl.querySelector('.translated').textContent = 'bank';
decorateResults(host, ['ru', 'nl'], {}, new Map(), false, 'bank');
assert.equal(ru.querySelector('.tag').textContent, 'RU · Google');
assert.ok(nl.hidden && !ru.hidden);
