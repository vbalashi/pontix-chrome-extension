const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const project = path.resolve(__dirname, '..');
let temp, build;
beforeAll(() => {
    // Exercise the standalone packer without using or replacing a developer's .build output.
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pontix-reader-'));
    fs.copyFileSync(path.join(project, 'build-reader.cjs'), path.join(temp, 'build-reader.cjs'));
    fs.symlinkSync(path.join(project, 'src'), path.join(temp, 'src'), 'dir');
    execFileSync(process.execPath, ['build-reader.cjs'], { cwd: temp });
    build = path.join(temp, '.build', 'reader');
    fs.writeFileSync(path.join(temp, 'package.json'), '{"type":"module"}');
});
afterAll(() => {
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
});
test('Reader is independent of the legacy build, with the registered Chrome identity and selected artwork', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(build, 'manifest.json')));
    expect(manifest.key).toBe(require('../src/manifest/manifest.json').key);
    expect(manifest.permissions.sort()).toEqual([
        'activeTab',
        'contextMenus',
        'identity',
        'sidePanel',
        'storage',
    ]);
    expect(manifest.content_scripts[0].matches).toEqual(['https://*/*', 'http://*/*']);
    for (const file of [
        manifest.background.service_worker,
        manifest.side_panel.default_path,
        ...manifest.content_scripts[0].js,
        ...Object.values(manifest.icons),
    ])
        expect(fs.existsSync(path.join(build, file))).toBe(true);
    expect(fs.readdirSync(build).join(' ')).not.toMatch(/supabase|\.env|fixture|node_modules/i);
    expect(
        fs
            .readFileSync(path.join(build, 'html/pontix.png'))
            .equals(fs.readFileSync(path.join(project, 'src/reader/pontix.png'))),
    ).toBe(true);
});
test.each([
    'sender',
    'provider',
    'concurrency',
    'conflicts',
    'unavailable',
    'existing',
    'create',
    'generated',
])('packaged Reader worker • %s', (scenario) => {
    execFileSync(process.execPath, [path.join(__dirname, 'fixtures', 'reader-worker.mjs'), build, scenario]);
});
