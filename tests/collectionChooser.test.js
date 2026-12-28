const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const code = fs.readFileSync(path.join(__dirname, '../src/scripts/collectionChooser.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const entry = { canCollect: true, matchRelation: 'exact', entryId: 'entry', ownerId: 'owner', languageCode: 'nl' };
const binding = { sourceKind: 'web_page', tabId: 7 };
const collections = [
    { id: 'list-1', name: 'Books', itemCount: 3 },
    { id: 'list-2', name: 'Books', itemCount: 6 },
];
const catalog = (items = collections, truncated = false) => ({ success: true, result: { collections: [...items], truncated } });
let dom;

function setup(overrides = {}, sourceBinding = binding) {
    dom = new JSDOM('<section></section>', { runScripts: 'outside-only' });
    dom.window.eval(code);
    const parent = dom.window.document.querySelector('section');
    const command = jest.fn();
    const isCurrent = jest.fn(() => true);
    dom.window.attachCollectionChooser({ parent, entry: { ...entry, ...overrides }, binding: sourceBinding, command, isCurrent });
    const button = label => [...parent.querySelectorAll('button')].find(node => node.textContent === label);
    const click = async label => {
        button(label).click();
        await tick();
    };
    return { parent, button, click, command, isCurrent };
}

afterEach(() => dom.window.close());

test.each([
    [{ canCollect: false }], [{ canCollect: 'yes' }], [{ matchRelation: 'similar' }],
    [{ ownerId: '' }], [{ entryId: '' }], [{ languageCode: '' }], [{}, null],
])('hides the chooser without collection authority, exact entry and binding (%p)', (overrides, source = binding) => {
    const { parent, command } = setup(overrides, source);
    expect(parent.children).toHaveLength(0);
    expect(command).not.toHaveBeenCalled();
});

test('opening is read-only and membership and actions use IDs even for duplicate names', async () => {
    const { parent, button, click, command } = setup({ collectionIds: ['list-2', 'unavailable'] });
    command.mockResolvedValueOnce(catalog(collections, true));
    expect(command).not.toHaveBeenCalled();
    await click('Add to collection');
    expect(command.mock.calls).toEqual([['platformCollections', { ownerId: 'owner', languageCode: 'nl' }]]);
    expect(parent.textContent).toContain('Only some collections');
    expect(parent.textContent).not.toContain('unavailable');
    const select = parent.querySelector('select');
    expect(select.value).toBe('list-2');
    expect(button('Add this meaning')).toBeUndefined();
    const link = parent.querySelector('a');
    expect(link.href).toBe('https://app.2000nl.app/?destination=statistics&view=words&goal=personal&topic=list-2');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    select.value = 'list-1';
    select.dispatchEvent(new dom.window.Event('change'));
    expect(parent.querySelector('a')).toBeNull();
    expect(command).toHaveBeenCalledTimes(1);
    command.mockResolvedValueOnce({ success: true, result: { listId: 'list-1', entryId: 'entry' } });
    const add = button('Add this meaning');
    add.click();
    add.click();
    await tick();
    expect(command).toHaveBeenCalledTimes(2);
    expect(command.mock.calls[1]).toEqual(['platformAddToCollection', {
        languageCode: 'nl', ownerId: 'owner', entryId: 'entry', listId: 'list-1', sourceBinding: binding,
    }]);
    expect(parent.querySelector('a').href).toMatch(/topic=list-1$/);
    expect(parent.textContent).toContain('Meaning added');
    add.click();
    expect(command).toHaveBeenCalledTimes(2);
});

test('creation requires a valid confirmed name and a separate explicit add', async () => {
    const { parent, click, command } = setup();
    command.mockResolvedValueOnce(catalog([]));
    await click('Add to collection');
    await click('New collection');
    const input = parent.querySelector('input');
    expect(input.value).toBe('From Pontix · NL');
    expect(input.maxLength).toBe(100);
    for (const name of ['', '  ', 'a'.repeat(101)]) {
        input.value = name;
        await click('Create private collection');
        expect(command).toHaveBeenCalledTimes(1);
    }
    input.value = '  Books  ';
    command.mockResolvedValueOnce({ success: false, error: 'duplicate_user_list' });
    await click('Create private collection');
    expect(parent.textContent).toContain('in use');
    input.value = '  <i>Unique</i>  ';
    command.mockResolvedValueOnce({ success: true, result: { listId: 'new', name: '<i>Unique</i>' } });
    await click('Create private collection');
    expect(command).toHaveBeenCalledTimes(3);
    expect(command.mock.calls[2]).toEqual(['platformCreateCollection', {
        ownerId: 'owner', languageCode: 'nl', sourceBinding: binding, name: '<i>Unique</i>',
    }]);
    expect(parent.querySelector('i')).toBeNull();
    expect(parent.querySelector('select').value).toBe('new');
    expect(parent.querySelector('a')).toBeNull();
    command.mockResolvedValueOnce({ success: true, result: { listId: 'new', entryId: 'entry' } });
    await click('Add this meaning');
    expect(command).toHaveBeenCalledTimes(4);
    expect(parent.querySelector('a').href).toMatch(/topic=new$/);
});

test.each([
    [{ success: false, error: 'collection_audience_confirmation_required' }, 'Sharing changed'],
    [{ success: false, error: 'collection_unavailable' }, 'collection is unavailable'],
    [{ success: false, error: 'entry_unavailable' }, 'Look up this meaning'],
    [{ success: false, error: 'stale_selection' }, 'Select the text again'],
    [{ success: true, result: { listId: 'other', entryId: 'entry' } }, 'Could not confirm'],
    [null, 'Could not confirm'],
])('does not confirm or retry an unavailable or unverified action (%p)', async (reply, message) => {
    const { parent, click, command } = setup();
    command.mockResolvedValueOnce(catalog());
    await click('Add to collection');
    if (reply) command.mockResolvedValueOnce(reply);
    else command.mockRejectedValueOnce(new Error('offline'));
    await click('Add this meaning');
    expect(parent.textContent).toContain(message);
    expect(parent.querySelector('a')).toBeNull();
    expect(command).toHaveBeenCalledTimes(2);
});

test('stale selection ignores pending results and rejects clicks on retained controls', async () => {
    let finish;
    const { parent, click, command, isCurrent } = setup();
    command.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await click('Add to collection');
    isCurrent.mockReturnValue(false);
    finish(catalog());
    await tick();
    expect(parent.querySelector('select')).toBeNull();
    await click('Close collections');
    expect(command).toHaveBeenCalledTimes(1);
});

test('cancel restores the chosen ID and Escape closes the chooser without writing', async () => {
    const { parent, button, click, command } = setup();
    command.mockResolvedValueOnce(catalog());
    await click('Add to collection');
    parent.querySelector('select').value = 'list-2';
    await click('New collection');
    await click('Cancel');
    expect(parent.querySelector('select').value).toBe('list-2');
    dom.window.document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    expect(dom.window.document.activeElement).toBe(button('Add to collection'));
    expect(parent.querySelector('select')).toBeNull();
    expect(command).toHaveBeenCalledTimes(1);
});
