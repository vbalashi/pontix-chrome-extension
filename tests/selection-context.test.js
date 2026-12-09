const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

test('consecutive occurrences of a phrase keep their own sentence and offset', async () => {
    const dom = new JSDOM('<p>Even wachten op de bus.  Even wachten bij het loket.</p>', {
        runScripts: 'outside-only',
        url: 'https://article.test',
    });
    const { window } = dom;
    const captured = [];
    try {
        window.chrome = {
            runtime: {
                async sendMessage(message) {
                    if (message.action === 'textSelected') captured.push(message);
                },
            },
        };
        window.console.log = jest.fn();
        window.eval(fs.readFileSync(path.join(__dirname, '../src/scripts/content.js'), 'utf8'));
        await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));

        async function select(node, start, end) {
            const range = window.document.createRange();
            range.setStart(node, start);
            range.setEnd(node, end);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            window.document.dispatchEvent(new window.Event('keyup'));
            await new Promise(resolve => window.setTimeout(resolve, 210));
        }

        const paragraph = window.document.querySelector('p');
        const node = paragraph.firstChild;
        const phrase = 'Even wachten';
        const second = node.textContent.lastIndexOf(phrase);
        await select(node, 0, phrase.length);
        await select(node, second, second + phrase.length);
        await select(node, second, second + phrase.length);
        expect(captured.map(({ selectedText, sentence, rangeStart }) =>
            [selectedText, sentence, rangeStart])).toEqual([
            [phrase, 'Even wachten op de bus.', 0],
            [phrase, 'Even wachten bij het loket.', 'Even wachten op de bus. '.length],
        ]);

        window.document.documentElement.lang = 'en';
        paragraph.innerHTML = 'De trein vertrekt. De <em lang="nl">trein</em> naar Utrecht komt later.';
        await select(paragraph.querySelector('em').firstChild, 0, 3);
        expect(captured.at(-1)).toMatchObject({
            selectedText: 'trein',
            languageCode: 'nl',
            sentence: 'De trein naar Utrecht komt later.',
        });

        const prefix = 'Eerder '.repeat(130);
        paragraph.textContent = prefix + 'bij het loket ' + 'later '.repeat(130) + '.';
        await select(paragraph.firstChild, prefix.length, prefix.length + 'bij het loket'.length);
        const excerpt = captured.at(-1).sentence;
        expect(excerpt.length).toBeLessThanOrEqual(500);
        expect(excerpt).toContain('Eerder bij het loket later');
        expect(excerpt.indexOf('bij het loket')).toBeGreaterThan(200);
    } finally {
        window.close();
    }
});
