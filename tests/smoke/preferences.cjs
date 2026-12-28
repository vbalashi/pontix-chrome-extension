// Exercise the packaged settings page with synthetic entitlements. No service worker or real account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function run() {
    const build = path.resolve(process.env.READER_BUILD || '.build/reader', 'html');
    assert.ok(process.env.CHROME_BINARY && fs.existsSync(path.join(build, 'readingPreferences.css')));
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BINARY, headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 320, height: 534 } });
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== 'https://reader.test') return route.abort();
            const file = path.join(build, url.pathname);
            if (url.pathname !== '/sidebar.html') return route.fulfill({ path: file });
            const body = fs.readFileSync(file, 'utf8').replace(/<script[^>]*><\/script>/g, '');
            return route.fulfill({ body, contentType: 'text/html' });
        });
        await page.goto('https://reader.test/sidebar.html');
        await page.evaluate(async () => {
            const { renderPreferences } = await import('./readingPreferences.js');
            const { setLocale } = await import('./readingLocale.js');
            const { icon } = await import('./readingControls.js');
            const menu = document.createElement('div');
            menu.className = 'reading-menu';
            menu.dataset.name = 'settings';
            document.body.className = 'reading-home';
            document.body.append(menu);
            document.querySelector('#profiles span').textContent = 'RU · NL';
            const settings = document.querySelector('#settings');
            icon(settings, 'settings', 'Настройки');
            const recent = document.querySelector('#recent');
            icon(recent, 'saved', 'Сохранённое');
            settings.before(recent);
            const paste = document.createElement('button');
            paste.id = 'paste-text';
            icon(paste, 'paste', 'Вставить текст');
            document.querySelector('#profiles').before(paste);
            document.querySelector('footer').remove();
            window.show = (kind) => {
                recent.hidden = kind === 'guest';
                menu.replaceChildren();
                menu.hidden = false;
                settings.setAttribute('aria-expanded', 'true');
                const state = { theme: kind === 'premium' ? 'dark' : 'light' };
                document.documentElement.dataset.theme = state.theme;
                window.action = null;
                renderPreferences(menu, {
                    state, connected: kind !== 'guest', favorites: ['ru', 'nl', 'en'],
                    access: {
                        success: kind !== 'unknown',
                        result: {
                            commercialEnabled: kind !== 'open',
                            contextTranslation: ['open', 'premium'].includes(kind) ? 'allowed' : 'premium_required',
                        },
                    },
                    changeTheme(value) { document.documentElement.dataset.theme = state.theme = value; },
                    changeLocale: setLocale,
                    manageLanguages() { window.action = 'languages'; },
                    retry() { window.action = 'retry'; },
                    openBilling() { window.action = 'billing'; },
                    signIn() { window.action = 'login'; },
                    signOut() { window.action = 'logout'; },
                    close() { menu.hidden = true; settings.setAttribute('aria-expanded', 'false'); },
                });
            };
        });
        for (const [kind, selector, action] of [
            ['guest', '#account-login', 'login'], ['free', '.pref-billing', 'billing'],
            ['premium', '#account-logout', 'logout'], ['unknown', '.pref-retry', 'retry'],
            ['open', '#account-logout', 'logout'],
        ]) {
            await page.mouse.move(0, 0);
            await page.evaluate(kind => window.show(kind), kind);
            await page.evaluate(() => document.fonts.ready);
            const menu = page.locator('.reading-menu');
            const bounds = await menu.boundingBox();
            assert.equal(bounds.width, 320);
            assert.equal(bounds.y + bounds.height, 534);
            assert.equal(await menu.evaluate(node => node.scrollWidth === node.clientWidth), true);
            assert.equal(await page.locator('main').isVisible(), false);
            assert.equal(await menu.locator('.pref-billing').count(), kind === 'free' ? 1 : 0);
            assert.equal(await menu.locator('.sense-brand').textContent(), kind === 'premium' ? '2000nl Premium' : kind === 'free' ? '2000nl Free' : '2000nl');
            if (process.env.PREF_SHOTS) {
                await page.screenshot({ path: path.join(process.env.PREF_SHOTS, kind + '.png') });
            }
            await page.locator(selector).click();
            assert.equal(await page.evaluate(() => window.action), action);
            await page.locator('#my-languages').click();
            assert.equal(await page.evaluate(() => window.action), 'languages');
            await page.locator('.theme-picker [value=dark]').click();
            assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
            for (const locale of ['en', 'nl', 'ru']) {
                await page.selectOption('#ui-language', locale);
                if (locale !== 'ru') assert.doesNotMatch(await menu.innerText(), /[а-яё]/i);
            }
            await page.locator('.pref-back').click();
            assert.equal(await menu.isVisible(), false);
            assert.equal(await page.locator('main').isVisible(), true);
            assert.ok(await page.locator('#settings').evaluate(el => el === document.activeElement));
        }
        console.log('Reader settings passed in five access states and three languages.');
    } finally {
        await browser.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
