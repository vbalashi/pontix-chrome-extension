const { JSDOM } = require('jsdom');
const loadContent = require('./fixtures/loadContent.cjs');
const { content_scripts: scripts } = require('../src/manifest/manifest.json');

test('reading helpers run before the observer, in the top frame only', () => {
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({ js: ['readingContext.js', 'content.js'], all_frames: false });
});

let window;
let document;
let messages;
beforeEach(async () => {
    ({ window } = new JSDOM('<html lang="nl"><body></body></html>', {
        url: 'https://reader.test/1', runScripts: 'outside-only',
    }));
    document = window.document;
    messages = [];
    window.chrome = { runtime: { async sendMessage(message) {
        if (message.action === 'textSelected') messages.push(message);
    } } };
    window.console.log = jest.fn();
    loadContent(window);
    await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
});

afterEach(() => window.close());

function select(node, start, end, last = node) {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(last, end);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
}

async function capture(type = 'keyup', delay = 215) {
    document.dispatchEvent(new window.Event(type));
    await new Promise(resolve => window.setTimeout(resolve, delay));
    return messages.at(-1);
}

test.each([
    ['news byline', 'Ik zag dr. Jansen bij de bakker.', 'bakker', 'bakker', 'Ik zag dr. Jansen bij de bakker.'],
    ['decimal', 'Het kost 1.50 euro.', 'euro', 'euro', 'Het kost 1.50 euro.'],
    ['possessive', 'Hier staan auto’s.', 'auto', 'auto’s', 'Hier staan auto’s.'],
    ['compound', 'Mijn e-mail werkt.', 'mail', 'e-mail', 'Mijn e-mail werkt.'],
    ['quotation', 'Ze zei: “Kom hier!” Ga nu.', 'hier', 'hier', 'Ze zei: “Kom hier!”'],
    ['CJK', '我读报。明天再来！', '天', '天', '明天再来！'],
    ['diacritic', 'Een cafe\u0301 aan zee.', 'afe', 'cafe\u0301', 'Een cafe\u0301 aan zee.'],
])('%s: translates only the chosen word in its sentence', async (_, original, fragment, selectedText, sentence) => {
    document.body.textContent = original;
    const start = original.indexOf(fragment);
    select(document.body.firstChild, start, start + fragment.length);
    const result = await capture();
    expect(result).toMatchObject({ selectedText, sentence });
    expect(result.containerText.slice(result.rangeStart, result.rangeEnd)).toBe(selectedText);
});

test('reader split runs and a line break keep the same sentence without joining adjacent words', async () => {
    document.body.innerHTML = '<div>Vorige alinea</div><p>Ik zag een<br><em lang="nl-BE">zee</em>hond op het ijs.</p>';
    select(document.querySelector('em').firstChild, 0, 3);
    const result = await capture('touchend');
    expect(result).toMatchObject({
        selectedText: 'zeehond', sentence: 'Ik zag een zeehond op het ijs.', languageCode: 'nl-BE',
        rangeStart: 'Ik zag een '.length, rangeEnd: 'Ik zag een zeehond'.length,
    });
});

test('ranges crossing inline markup, NBSP and BR derive offsets from visible text', async () => {
    document.body.innerHTML = '<p>Wij <a>gaan</a><br><span>naar&nbsp;  de</span> markt.</p>';
    select(document.querySelector('a').firstChild, 1, 4, document.querySelector('span').firstChild);
    expect(await capture()).toMatchObject({
        selectedText: 'gaan naar', sentence: 'Wij gaan naar de markt.', rangeStart: 4, rangeEnd: 13,
    });
});

test('hidden and non-reading content stays out of the sentence and locator', async () => {
    document.body.innerHTML = '<p>Het <script>private</script><span hidden>private</span>' +
        '<span style="display:none">private</span><style>private</style>' +
        '<textarea>private</textarea><strong>boek</strong> is uit.</p>';
    select(document.querySelector('strong').firstChild, 0, 4);
    expect(await capture()).toMatchObject({ selectedText: 'boek', sentence: 'Het boek is uit.' });
    expect(JSON.stringify(messages)).not.toContain('private');
});

test('long articles send a small, normalized excerpt with the selected occurrence inside', async () => {
    const prefix = 'irrelevant ' + 'tekst '.repeat(4000);
    document.body.textContent = prefix + 'markt ' + 'tekst '.repeat(4000) + 'irrelevant';
    select(document.body.firstChild, prefix.length, prefix.length + 5);
    const result = await capture();
    expect(result.containerText.length).toBeLessThanOrEqual(1000);
    expect(result.containerText.slice(result.rangeStart, result.rangeEnd)).toBe('markt');
    expect(result.sentence).toContain('markt');
    expect(result.sentence.length).toBeLessThanOrEqual(500);
    expect(JSON.stringify(messages)).not.toContain('irrelevant');
});

test('the observer sees the release even if the article consumes mouseup', async () => {
    document.body.innerHTML = '<p data-testid>Het laatste nieuws.</p>';
    const article = document.querySelector('p');
    article.addEventListener('mouseup', event => event.stopPropagation());
    article.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    select(article.firstChild, 12, 18);
    await capture('selectionchange', 600);
    expect(messages).toHaveLength(0);
    article.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    await new Promise(resolve => window.setTimeout(resolve, 700));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ selectedText: 'nieuws', sentence: 'Het laatste nieuws.' });
});

test('SPA navigation invalidates a repeated selection in a reused text node', async () => {
    document.body.innerHTML = '<p>De <b>bank</b> is rood.</p>';
    select(document.querySelector('b').firstChild, 0, 4);
    const first = await capture();
    window.history.pushState({}, '', '/2');
    document.querySelector('p').lastChild.data = ' is dicht.';
    const second = await capture();
    expect(second.navigationId).not.toBe(first.navigationId);
    expect(second.sentence).toBe('De bank is dicht.');
});

test('the second occurrence in one sentence can be highlighted without searching from zero', async () => {
    document.body.innerHTML = '<p>Vorige zin. De bank staat bij de <b>bank</b>.</p>';
    select(document.querySelector('b').firstChild, 0, 4);
    const result = await capture();
    expect(result.sentence).toBe('De bank staat bij de bank.');
    expect(result.rangeStart).toBe('De bank staat bij de '.length);
    expect(result.sentence.slice(result.rangeStart, result.rangeEnd)).toBe('bank');
});

test('native trailing whitespace does not pull the next word into a double-click', async () => {
    document.body.innerHTML = '<p>Een markt voor boeken.</p>';
    select(document.querySelector('p').firstChild, 4, 10);
    expect(await capture()).toMatchObject({ selectedText: 'markt', sentence: 'Een markt voor boeken.' });
});

test('text fields expose only the selected substring and no stale DOM context', async () => {
    document.body.innerHTML = '<p>private</p><textarea>private boek private</textarea>';
    const field = document.querySelector('textarea');
    field.focus();
    field.setSelectionRange(8, 12);
    select(document.querySelector('p').firstChild, 0, 7);
    expect(await capture()).toMatchObject({ selectedText: 'boek', sentence: 'boek', containerText: '' });
    expect(JSON.stringify(messages)).not.toContain('private');
});

test.each(['current-password', 'new-password', 'one-time-code', 'cc-number', 'cc-csc'])(
    'masked and sensitive controls never send a %s selection', async autocomplete => {
        document.body.innerHTML = '<div></div>';
        const root = document.querySelector('div').attachShadow({ mode: 'open' });
        root.innerHTML = '<input type="text" autocomplete="' + autocomplete + '" value="private">';
        const input = root.firstChild;
        input.focus();
        input.select();
        const getSelection = jest.spyOn(window, 'getSelection');
        await capture();
        expect(getSelection).not.toHaveBeenCalled();
        expect(messages).toHaveLength(0);
    }
);

test('an open reader shadow root supplies its own selection when exposed by Chrome', async () => {
    document.body.innerHTML = '<div></div>';
    const root = document.querySelector('div').attachShadow({ mode: 'open' });
    root.innerHTML = '<p>Ze leest het <i>boek</i> snel.</p>';
    const target = root.querySelector('i');
    const range = document.createRange();
    range.selectNodeContents(target);
    root.getSelection = () => ({ rangeCount: 1, getRangeAt: () => range, toString: () => range.toString() });
    target.dispatchEvent(new window.Event('touchend', { composed: true, bubbles: true }));
    await new Promise(resolve => window.setTimeout(resolve, 220));
    expect(messages.at(-1)).toMatchObject({ selectedText: 'boek', sentence: 'Ze leest het boek snel.' });
});

test('very long single tokens never leave the page in a truncated or raw payload', async () => {
    document.body.textContent = 'x'.repeat(2500);
    select(document.body.firstChild, 0, 2500);
    expect(await capture()).toMatchObject({ selectedText: '', sentence: '', containerText: '', error: expect.any(String) });
    expect(JSON.stringify(messages)).not.toContain('x'.repeat(50));
});

test('a range rooted inside a hidden run cannot disclose the hidden prefix', async () => {
    document.body.innerHTML = '<p>De <span hidden>private</span><em>bank</em> is dicht.</p>';
    select(document.querySelector('span').firstChild, 3, 4, document.querySelector('em').firstChild);
    await capture();
    expect(messages).toHaveLength(0);
});

test('hidden runs inside a visible selection are filtered even across markup', async () => {
    document.body.innerHTML = '<p>De <b>bank</b><span hidden>private</span> <em>is</em> dicht.</p>';
    select(document.querySelector('b').firstChild, 0, 2, document.querySelector('em').firstChild);
    expect(await capture()).toMatchObject({ selectedText: 'bank is', sentence: 'De bank is dicht.' });
    expect(JSON.stringify(messages)).not.toContain('private');
});

test('nbsp, ordinary spaces and soft hyphens normalize without shifting the locator', async () => {
    document.body.innerHTML = '<p>Een&nbsp;  hand&shy;boek helpt.</p>';
    select(document.querySelector('p').firstChild, 11, 14);
    expect(await capture()).toMatchObject({
        selectedText: 'handboek', sentence: 'Een handboek helpt.', rangeStart: 4, rangeEnd: 12,
    });
});

test('late selections spanning tags in a reader do not require walking every preceding run', async () => {
    document.body.innerHTML = '<p>' + '<span>x </span>'.repeat(700) +
        '<b>op</b><span hidden>private</span> <em>tijd</em>.</p>';
    select(document.querySelector('b').firstChild, 0, 4, document.querySelector('em').firstChild);
    const result = await capture();
    expect(result.selectedText).toBe('op tijd');
    expect(result.containerText.slice(result.rangeStart, result.rangeEnd)).toBe('op tijd');
    expect(JSON.stringify(messages)).not.toContain('private');
});
