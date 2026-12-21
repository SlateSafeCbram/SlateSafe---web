'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const ROOT = __dirname;
const CABLE_PDP = 'product/flat-90-degree-usb-c-ribbon-extension-cable/index.html';
const KIT_PDP = 'product/tablet-enclosure-kit-samsung-tab-a9/index.html';
const CABLE_SHIPPING = 'Ships $5.75, free with the enclosure kit';

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function htmlFiles() {
    return execFileSync('git', ['ls-files', '*.html'], { cwd: ROOT, encoding: 'utf8' })
        .split('\n')
        .filter(Boolean);
}

function cableLd(html) {
    const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = re.exec(html))) {
        const block = JSON.parse(match[1]);
        if (block['@type'] === 'Product') return block;
    }
    return null;
}

test('every footer says (c) 2026', () => {
    let footers = 0;
    for (const rel of htmlFiles()) {
        const html = read(rel);
        const years = [...html.matchAll(/&copy; (\d{4}) SlateSafe/g)].map((m) => m[1]);
        assert.equal(/©\s*\d{4}/.test(html), false, `${rel} uses &copy; for the copyright`);
        for (const year of years) {
            assert.equal(year, '2026', `${rel} footer year`);
        }
        footers += years.length;
    }
    assert.ok(footers >= 11, 'all public pages have a footer copyright');
});

test('cable PDP shipping line matches the policy, JSON-LD, and worker rate', () => {
    const pdp = read(CABLE_PDP);
    assert.equal(pdp.split(CABLE_SHIPPING).length - 1, 1, 'cable PDP shows the shipping line once');
    const line = pdp.match(/<p[^>]*data-cable-shipping[^>]*>([^<]*)<\/p>/);
    assert.ok(line, 'shipping line is static HTML');
    assert.equal(line[1], CABLE_SHIPPING);
    assert.equal(/x-show|x-cloak/.test(line[0]), false, 'static PDP line renders without JS');
    const buy = pdp.indexOf('@click="buyNow()"');
    const note = pdp.indexOf('United States shipping only', buy);
    const ship = pdp.indexOf(CABLE_SHIPPING);
    assert.ok(buy > 0 && ship > buy && ship < note, 'shipping line sits after Buy and before the US-only note');

    const rate = CABLE_SHIPPING.match(/\$(\d+\.\d{2})/)[1];
    const policy = read('shipping-policy.html');
    assert.match(policy, new RegExp(`Cable-only orders ship USPS Ground for \\$${rate.replace('.', '\\.')}`));
    assert.match(policy, /Orders that include the enclosure kit ship free, including any cables\./);
    assert.equal(Number(cableLd(pdp).offers.shippingDetails.shippingRate.value), Number(rate));
    const worker = read('worker/src/checkout.js');
    assert.match(worker, new RegExp(`amount: ${Math.round(Number(rate) * 100)}, currency: 'usd'`));

    assert.equal(read(KIT_PDP).includes(CABLE_SHIPPING), false, 'kit PDP does not show the cable line');
    const generic = read('product.html');
    assert.match(
        generic,
        /data-cable-shipping x-show="productData && productData\.handle === 'flat-90-degree-usb-c-ribbon-extension-cable'"[^>]*>Ships \$5\.75, free with the enclosure kit<\/p>/,
        'product.html shows the line only for the cable'
    );
});

test('kit PDP shows a free US shipping line next to the price', () => {
    const kit = read(KIT_PDP);
    const line = kit.match(/<p[^>]*data-kit-shipping[^>]*>([^<]*)<\/p>/);
    assert.ok(line, 'kit shipping line is static HTML');
    assert.equal(line[1], 'Free US shipping');
    assert.equal(/x-show|x-cloak/.test(line[0]), false, 'static kit line renders without JS');
    const price = kit.indexOf('>$56.00<');
    const ship = kit.indexOf('data-kit-shipping');
    const buy = kit.indexOf('@click="buyNow()"');
    assert.ok(price > 0 && ship > price && buy > ship, 'kit shipping line sits under the price and above Buy');
    const generic = read('product.html');
    assert.match(
        generic,
        /data-kit-shipping x-show="productData && productData\.handle === 'tablet-enclosure-kit-samsung-tab-a9'"[^>]*>Free US shipping<\/p>/
    );
});

test('desktop PDP puts Buy beside the price, before the description', () => {
    for (const rel of [CABLE_PDP, KIT_PDP, 'product.html']) {
        const html = read(rel);
        const heading = html.indexOf('class="pdp-heading"');
        const purchase = html.indexOf('class="pdp-purchase"');
        const body = html.indexOf('class="pdp-body"');
        const buy = html.indexOf('@click="buyNow()"');
        assert.ok(heading > 0 && purchase > heading && body > purchase, `${rel} order is heading, purchase, body`);
        assert.ok(buy > purchase && buy < body, `${rel} Buy is in the purchase block above the description`);
    }
});

test('cable gallery video thumbnail uses a poster image', () => {
    const products = JSON.parse(read('products.json')).products;
    const cable = products.find((product) => product.sku === 'CAB-RA20CM-MF-BLK-V1');
    const video = (cable.media || []).find((item) => item.type === 'EXTERNAL_VIDEO');
    assert.ok(video && video.thumbnailUrl, 'cable video has a thumbnailUrl');
    assert.match(video.thumbnailUrl, /^https:\/\/i\.ytimg\.com\/vi\/kKh0tnXnm_Q\/hqdefault\.jpg$/);
    for (const rel of [CABLE_PDP, KIT_PDP, 'product.html']) {
        const html = read(rel);
        assert.match(html, /item\.thumbnailUrl/, rel);
        assert.match(html, /gallery-video-play|Play Icon Overlay/, rel);
    }
});

const GA_ORIGINS = {
    'script-src': ['https://www.googletagmanager.com'],
    'connect-src': ['https://www.google-analytics.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com'],
    'img-src': ['https://www.google-analytics.com', 'https://www.googletagmanager.com']
};

test('pages that load analytics.js allow GA in their CSP', () => {
    let pages = 0;
    for (const rel of htmlFiles()) {
        const html = read(rel);
        if (!html.includes('src="/analytics.js"') && !html.includes('src="analytics.js"')) continue;
        pages += 1;
        const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/);
        assert.ok(csp, `${rel} has a CSP`);
        const directives = Object.fromEntries(csp[1].split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
        for (const [directive, origins] of Object.entries(GA_ORIGINS)) {
            for (const origin of origins) {
                assert.ok((directives[directive] || []).includes(origin), `${rel} ${directive} allows ${origin}`);
            }
        }
        assert.ok(html.indexOf('cookie-consent.js') < html.indexOf('analytics.js'), `${rel} loads consent before analytics`);
    }
    assert.ok(pages >= 11, 'analytics.js is on every public page');
});

function runAnalytics(consented) {
    const docListeners = {};
    const winListeners = {};
    const appended = [];
    const consent = { value: consented };
    const document = {
        head: { appendChild: (el) => appended.push(el) },
        createElement: () => ({}),
        addEventListener: (name, fn) => { (docListeners[name] = docListeners[name] || []).push(fn); }
    };
    const store = { hasConsented: () => consent.value };
    const Alpine = { store: (name) => (name === 'cookieConsent' ? store : undefined) };
    // The context is the browser global, so window.dataLayer and dataLayer match.
    const window = vm.createContext({
        document,
        Alpine,
        Date,
        addEventListener: (name, fn) => { (winListeners[name] = winListeners[name] || []).push(fn); }
    });
    vm.runInContext('var window = globalThis;', window);
    vm.runInContext(read('analytics.js'), window);
    for (const fn of docListeners['alpine:initialized'] || []) fn();
    return { appended, window, winListeners, consent };
}

test('returning visitor with saved consent loads gtag once Alpine is initialized', () => {
    const { appended, window } = runAnalytics(true);
    assert.equal(appended.length, 1);
    assert.equal(appended[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-1XB9ZLWTV0');
    assert.equal(typeof window.gtag, 'function');
    window.SlateSafeAnalytics.init();
    assert.equal(appended.length, 1, 'gtag.js is not loaded twice');
});

test('no saved consent means no gtag until Accept', () => {
    const { appended, window, winListeners, consent } = runAnalytics(false);
    assert.equal(appended.length, 0);
    assert.equal(window.gtag, undefined);
    window.SlateSafeAnalytics.trackAddToCart({ id: 'x', title: 'x', price: 1, quantity: 1 });
    assert.equal(appended.length, 0, 'events before consent do not load gtag');
    const listeners = winListeners.cookieConsentChanged || [];
    assert.equal(listeners.length, 1, 'Accept path listener is registered');
    consent.value = true;
    listeners[0]({ detail: { consented: true, type: 'accepted' } });
    assert.equal(appended.length, 1, 'Accept loads gtag once');
    assert.equal(appended[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-1XB9ZLWTV0');
    assert.equal(typeof window.gtag, 'function');
    listeners[0]({ detail: { consented: true, type: 'accepted' } });
    assert.equal(appended.length, 1, 'a second Accept does not load gtag again');
});

test('sticky header offset is applied to scroll anchors', () => {
    const css = read('src/input.css');
    assert.match(css, /--site-header-offset:\s*65px/);
    assert.match(css, /scroll-padding-top:\s*var\(--site-header-offset\)/);
    assert.match(css, /\.gallery-thumbnail\s*\{\s*scroll-margin-top:\s*var\(--site-header-offset\)/);
    assert.doesNotMatch(css, /:target\s*,|#contact\s*\{/);
    const built = read('dist/output.css');
    assert.match(built, /scroll-padding-top:var\(--site-header-offset\)/);
    assert.doesNotMatch(built, /:target[,{]|#contact\{/);
});

test('mobile catalog selects are 44px and desktop cookie banner leaves the hero CTAs clear', () => {
    const css = read('src/input.css');
    assert.match(css, /\.catalog-controls select\s*\{[^}]*min-height:\s*44px/);
    assert.match(css, /body\.cookie-banner-open \.hero-section/);
    assert.match(read('cookie-consent.js'), /cookie-banner-open/);
    assert.match(read('products.html'), /x-model="filterCategory" class="min-h-11/);
    assert.match(read('products.html'), /x-model="sortBy" class="min-h-11/);
    const built = read('dist/output.css');
    assert.match(built, /min-height:44px/);
    assert.match(built, /cookie-banner-open/);
});

test('cookie privacy link is a marked 44px target and GA still waits for consent', () => {
    let banners = 0;
    for (const rel of htmlFiles()) {
        const html = read(rel);
        if (!html.includes('Learn more in our Privacy Policy')) continue;
        banners += 1;
        assert.match(html, /class="cookie-privacy [^"]*">Learn more in our Privacy Policy/, rel);
        assert.match(html, /cookieConsent\.accept\(\)/, rel);
        assert.match(html, /SlateSafeAnalytics\.init\(\)/, rel);
        assert.doesNotMatch(html, /cookieConsent\.(?:accept|reject)\(\);\s*bannerOpen = false/, rel);
    }
    assert.ok(banners >= 9, 'cookie banner is on the public pages that had one');
    assert.match(read('src/input.css'), /\.cookie-privacy\s*\{[^}]*min-height:\s*44px/);
    assert.match(read('analytics.js'), /hasConsented/);
    assert.match(read('cookie-consent.js'), /catch \(e\) \{[\s\S]*syncCookieBannerClass\(this\.showBanner\)/);
});

test('PDP galleries use generated thumbs and do not lazy-load the visible hero', () => {
    const js = read('product-gallery.js');
    const fn = js.slice(0, js.indexOf('document.addEventListener'));
    const context = {};
    vm.runInNewContext(fn, context);
    const products = JSON.parse(read('products.json')).products;
    let images = 0;
    for (const product of products) {
        for (const item of product.media || []) {
            if ((item.type || 'IMAGE').toUpperCase() !== 'IMAGE') continue;
            images += 1;
            const original = path.join(ROOT, item.url);
            for (const folder of ['thumbs', 'w800']) {
                const rel = context.slatesafeRenditionUrl(item.url, folder).replace(/^\//, '');
                const file = path.join(ROOT, rel);
                assert.ok(fs.existsSync(file), rel);
                assert.ok(fs.statSync(file).size < fs.statSync(original).size, `${rel} is smaller than the source`);
            }
            const fromRoot = context.slatesafeRenditionUrl('/' + item.url, 'thumbs');
            assert.equal(fromRoot, '/' + context.slatesafeRenditionUrl(item.url, 'thumbs'));
            const srcset = context.slatesafeSrcset('/' + item.url);
            assert.ok(srcset, `${item.url} has a srcset`);
            const parts = srcset.split(',').map((part) => part.trim().split(/\s+/));
            assert.equal(parts.length, 2, item.url);
            for (const [candidate, descriptor] of parts) {
                const claimed = Number(descriptor.replace(/w$/, ''));
                const file = path.join(ROOT, candidate.replace(/^\//, ''));
                assert.equal(claimed, imageWidth(file), `${candidate} descriptor`);
            }
        }
    }
    assert.equal(
        context.slatesafeSrcset('/images/products/CAB-RA20CM-MF-BLK-V1/03-white-full-length.jpg'),
        '/images/products/CAB-RA20CM-MF-BLK-V1/w800/03-white-full-length.jpg 600w, /images/products/CAB-RA20CM-MF-BLK-V1/03-white-full-length.jpg 1600w'
    );
    assert.match(context.slatesafeSrcset('/images/flat-cable-macro.png'), /flat-cable-macro\.png 1024w$/);
    assert.match(context.slatesafeSrcset('/images/samsung-tab-a9.png'), /samsung-tab-a9\.png 1195w$/);
    assert.ok(images >= 18, 'both galleries are covered');
    for (const rel of [CABLE_PDP, KIT_PDP, 'product.html']) {
        const html = read(rel);
        assert.match(html, /loading="lazy"/, rel);
        assert.match(html, /decoding="async"/, rel);
        assert.match(html, /mainSrcset\(item\.url\)/, rel);
        assert.equal(/object-contain"\s+loading="lazy"/.test(html), false, `${rel} hero image is not lazy`);
    }
    const cart = read('cart.js');
    assert.match(cart, /aria-live', 'polite'/);
    assert.match(cart, /Item added to cart!/);
    assert.match(cart, /Item added to cart! \$\{this\.cableBundleNotice\}/);
    assert.equal(cart.includes("show('Item added to cart!'"), false, 'success stays off the visible toast');
});

function imageWidth(file) {
    const data = fs.readFileSync(file);
    if (data[0] === 0xff && data[1] === 0xd8) {
        let i = 2;
        while (i < data.length - 8) {
            if (data[i] !== 0xff) {
                i += 1;
                continue;
            }
            while (i < data.length && data[i] === 0xff) i += 1;
            const marker = data[i];
            i += 1;
            if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
                return data.readUInt16BE(i + 5);
            }
            if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
            i += data.readUInt16BE(i);
        }
    }
    throw new Error(`no width for ${file}`);
}
