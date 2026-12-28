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
    const base = require('../src/manifest/manifest.json');
    const { createHash } = require('node:crypto');
    const chromeId = (key) =>
        createHash('sha256')
            .update(Buffer.from(key, 'base64'))
            .digest('hex')
            .slice(0, 32)
            .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
    expect(chromeId(base.key)).toBe('ofmhmmhipihfilncknbacapjhdfhjnhn');
    expect(chromeId(manifest.key)).toBe('odbdniaogfjdkaalmomnjmlnpphhcnad');
    expect(manifest.name).toBe('Pontix');
    expect(manifest.action.default_title).toBe('Pontix');
    expect(manifest.background.service_worker).toBe('reader-worker-' + manifest.version + '.js');
    expect(manifest.host_permissions).toContain('https://app.2000nl.app/*');
    expect(manifest.content_security_policy.extension_pages).toContain('https://app.2000nl.app');
    expect(JSON.stringify(manifest)).not.toContain('2000.dilum.io');
    const bundled = fs.readFileSync(path.join(build, 'platformClient.js'), 'utf8');
    expect(bundled).toContain("DEFAULT_2000NL_CLIENT_ID = 'pontix_chrome_reader_test'");
    expect(bundled).not.toContain("'pontix_chrome'");
    expect(fs.readFileSync(path.join(project, 'src/scripts/platformClient.js'), 'utf8')).toContain(
        "DEFAULT_2000NL_CLIENT_ID = 'pontix_chrome'",
    );
    expect(manifest.optional_permissions).toEqual(['clipboardRead']);
    expect(manifest.permissions.sort()).toEqual([
        'activeTab',
        'contextMenus',
        'identity',
        'sidePanel',
        'storage',
    ]);
    expect(manifest.content_scripts[0].matches).toEqual(['https://*/*', 'http://*/*']);
    expect(manifest.content_scripts).toHaveLength(2);
    expect(manifest.content_scripts[0]).toMatchObject({
        all_frames: true,
        match_origin_as_fallback: true,
        js: ['readingContext.js', 'calibreFrame.js'],
    });
    expect(manifest.content_scripts[1].all_frames).not.toBe(true);
    expect(manifest.content_scripts[1].js).toEqual(['readerFrames.js', 'content.js']);
    for (const file of [
        manifest.background.service_worker,
        manifest.side_panel.default_path,
        ...manifest.content_scripts.flatMap((entry) => entry.js),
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
test('the explicit store target is isolated, with its own client and only two network destinations', () => {
    execFileSync(process.execPath, ['build-reader.cjs', '--store'], { cwd: temp });
    const output = path.join(temp, '.build', 'reader-store');
    const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json')));
    expect(manifest.key).toBe(require('../src/manifest/manifest.json').key);
    expect(manifest.host_permissions).toEqual(['https://app.2000nl.app/*', 'https://translate.googleapis.com/*']);
    expect(manifest.content_security_policy.extension_pages).toBe(
        "script-src 'self'; object-src 'none'; connect-src 'self' https://app.2000nl.app https://translate.googleapis.com",
    );
    expect(fs.readFileSync(path.join(output, 'platformClient.js'), 'utf8')).toContain(
        "DEFAULT_2000NL_CLIENT_ID = 'pontix_chrome'",
    );
    expect(fs.readFileSync(path.join(output, 'html/readerTarget.js'), 'utf8')).toContain('legacyReaderProfiles = false');
    expect(fs.readFileSync(path.join(build, 'html/readerTarget.js'), 'utf8')).toContain('legacyReaderProfiles = true');
});
test.each([
    'sender',
    'discussion',
    'reader-access',
    'provider',
    'phrase',
    'senses',
    'access',
    'concurrency',
    'conflicts',
    'fragment',
    'withTranslation',
    'unavailable',
    'existing',
    'create',
    'generated',
])('packaged Reader worker • %s', (scenario) => {
    execFileSync(process.execPath, [path.join(__dirname, 'fixtures', 'reader-worker.mjs'), build, scenario]);
});

test('Reader validates sentence ranges, separates meanings and displays untrusted notes as text', () => {
    execFileSync(process.execPath, [path.join(__dirname, 'fixtures', 'reader-presentation.mjs'), build]);
});
