'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;

const PRODUCT_PAGES = [
    'product/tablet-enclosure-kit-samsung-tab-a9/index.html',
    'product/flat-90-degree-usb-c-ribbon-extension-cable/index.html',
    'products/tablet-enclosure-kit-samsung-tab-a9.html',
    'products/flat-90-degree-usb-c-ribbon-extension-cable.html'
];

const CANONICAL_PRODUCT_PAGES = PRODUCT_PAGES.filter((file) => file.startsWith('product/'));

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function jsonLdBlocks(html, rel) {
    const blocks = [];
    const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = re.exec(html))) {
        let parsed;
        try {
            parsed = JSON.parse(match[1]);
        } catch (err) {
            assert.fail(`${rel} has a JSON-LD block that JSON.parse rejected: ${err.message}`);
        }
        blocks.push(parsed);
    }
    return blocks;
}

function catalog() {
    const data = JSON.parse(read('products.json'));
    const bySku = new Map();
    for (const product of data.products) {
        bySku.set(product.sku, product);
    }
    return bySku;
}

function policyShipping(policyHtml) {
    const cable = policyHtml.match(/USB-C cable:<\/strong>\s*USPS Ground \$(\d+\.\d{2})/);
    const cableOnly = policyHtml.match(/Cable-only orders ship USPS Ground for \$(\d+\.\d{2})/);
    assert.ok(cable, 'shipping-policy.html states the USB-C cable USPS Ground rate');
    assert.ok(cableOnly, 'shipping-policy.html states the cable-only USPS Ground rate');
    assert.equal(cable[1], cableOnly[1]);
    assert.match(policyHtml, /Samsung Tab A11\+ \/ A9\+ enclosure:<\/strong>\s*USPS Ground free/);
    assert.match(policyHtml, /Orders that include the enclosure kit ship free, including any cables\./);
    assert.match(policyHtml, /United States shipping addresses/);

    const handling = policyHtml.match(/prepared for shipment within <strong>(\d+)-(\d+) business days<\/strong>/);
    const transit = policyHtml.match(/Typically delivered in <strong>(\d+)-(\d+) business days<\/strong>/);

    return {
        cable: Number(cable[1]),
        kit: 0,
        handling: handling ? { min: Number(handling[1]), max: Number(handling[2]) } : null,
        transit: transit ? { min: Number(transit[1]), max: Number(transit[2]) } : null
    };
}

function rateForProduct(product, rates) {
    if (product.category === 'cables') return rates.cable;
    if (product.category === 'enclosures') return rates.kit;
    assert.fail(`no shipping-policy rate mapped for ${product.sku}`);
}

function assertTime(label, actual, expected) {
    if (!expected) {
        assert.equal(actual, undefined, `${label} is omitted because the shipping policy does not state it`);
        return;
    }
    assert.equal(actual['@type'], 'QuantitativeValue', label);
    assert.equal(actual.minValue, expected.min, label);
    assert.equal(actual.maxValue, expected.max, label);
    assert.equal(actual.unitCode, 'DAY', label);
}

function offersFrom(blocks) {
    const offers = [];
    for (const block of blocks) {
        if (block['@type'] === 'Product' && block.offers) offers.push(block);
    }
    return offers;
}

const ORG_ID = 'https://slatesafe.com/#organization';
const RETURN_POLICY_ID = 'https://slatesafe.com/#merchant-return-policy';

function assertReturnPolicy(policy, windowDays) {
    assert.equal(policy['@type'], 'MerchantReturnPolicy');
    assert.equal(policy['@id'], RETURN_POLICY_ID);
    assert.equal(policy.applicableCountry, 'US');
    assert.equal(policy.returnPolicyCategory, 'https://schema.org/MerchantReturnFiniteReturnWindow');
    assert.equal(policy.merchantReturnDays, Number(windowDays));
    assert.equal(policy.returnMethod, 'https://schema.org/ReturnByMail');
    assert.equal(policy.returnFees, 'https://schema.org/ReturnFeesCustomerResponsibility');
    assert.equal(policy.customerRemorseReturnFees, 'https://schema.org/ReturnFeesCustomerResponsibility');
    assert.equal(policy.customerRemorseReturnLabelSource, 'https://schema.org/ReturnLabelCustomerResponsibility');
    assert.equal(policy.itemDefectReturnFees, 'https://schema.org/FreeReturn');
    assert.equal(policy.restockingFee['@type'], 'MonetaryAmount');
    assert.equal(Number(policy.restockingFee.value), 0);
    assert.equal(policy.restockingFee.currency, 'USD');
    assert.equal(policy.returnShippingFeesAmount, undefined);
}

function assertOfferReturnReference(offer, sku) {
    const policy = offer.hasMerchantReturnPolicy;
    assert.deepEqual(policy, { '@id': RETURN_POLICY_ID }, `${sku} offer references the organization return policy by @id only`);
    assert.equal(policy['@type'], undefined, `${sku} offer does not embed a MerchantReturnPolicy`);
    assert.equal(policy.itemDefectReturnFees, undefined);
    assert.equal(policy.returnFees, undefined);
    assert.equal(policy.restockingFee, undefined);
}

test('product JSON-LD parses, matches products.json prices, and matches the shipping policy', () => {
    const bySku = catalog();
    const rates = policyShipping(read('shipping-policy.html'));
    const returns = read('returns.html');
    const windowDays = returns.match(/(\d+) days after receiving your item to request a return/);
    assert.ok(windowDays, 'returns.html states the return window');
    assert.match(returns, /Approved returns must be sent by mail\./);
    assert.match(returns, /For change-of-mind returns, you pay return shipping\./);
    assert.match(returns, /If we sent the wrong item or it arrives defective\/damaged, we cover return shipping\./);
    assert.match(returns, /No restocking fee when the return meets the unused \/ original-packaging rules\./);
    assert.match(returns, /We do not provide prepaid return labels for change-of-mind returns\./);
    assert.match(returns, /United States addresses only\./);

    const homeBlocks = jsonLdBlocks(read('index.html'), 'index.html');
    assert.equal(homeBlocks.length, 2, 'index.html JSON-LD is the organization block plus the website block');
    const org = homeBlocks.find((block) => block['@type'] === 'Organization');
    const site = homeBlocks.find((block) => block['@type'] === 'WebSite');
    assert.ok(org, 'index.html has an Organization JSON-LD block');
    assert.ok(site, 'index.html has a WebSite JSON-LD block');
    assert.equal(org['@id'], ORG_ID);
    assert.equal(org.name, 'SlateSafe');
    assert.equal(org.url, 'https://slatesafe.com');
    assert.equal(org.logo, 'https://slatesafe.com/logo.svg');
    assertReturnPolicy(org.hasMerchantReturnPolicy, windowDays[1]);
    assert.equal(site.name, 'SlateSafe');
    assert.equal(site.url, 'https://slatesafe.com');
    assert.equal(site.hasMerchantReturnPolicy, undefined);

    let canonicalOffers = 0;
    for (const rel of PRODUCT_PAGES) {
        const html = read(rel);
        const blocks = jsonLdBlocks(html, rel);
        const products = offersFrom(blocks);
        const canonical = CANONICAL_PRODUCT_PAGES.includes(rel);

        if (canonical) {
            assert.equal(products.length, 1, `${rel} has one Product offer`);
            const crumbs = blocks.filter((block) => block['@type'] === 'BreadcrumbList');
            assert.equal(crumbs.length, 1, `${rel} has a separate BreadcrumbList`);
            assert.equal(blocks.length, 2, `${rel} JSON-LD is the product block plus the breadcrumb block`);
            canonicalOffers += 1;
        }

        for (const productLd of products) {
            const product = bySku.get(productLd.sku);
            assert.ok(product, `${rel} sku ${productLd.sku} is in products.json`);
            assert.equal(productLd.sku, product.sku, `${product.sku} sku is unchanged`);
            assert.equal(product.mpn, product.sku, `${product.sku} catalog mpn`);
            assert.equal(productLd.mpn, product.mpn, `${product.sku} mpn`);
            assert.deepEqual(productLd.brand, { '@type': 'Brand', name: 'SlateSafe' }, `${product.sku} brand`);
            assert.equal(productLd.gtin, undefined, `${product.sku} has no gtin`);
            assert.equal(productLd.gtin13, undefined, `${product.sku} has no gtin13`);
            assert.equal(
                Object.keys(productLd).some((key) => key.toLowerCase().includes('gtin')),
                false,
                `${product.sku} has no gtin field`
            );
            assert.equal(productLd.image, `https://slatesafe.com/${product.image}`, `${product.sku} schema image`);
            const offer = productLd.offers;
            assert.equal(offer['@type'], 'Offer');
            assert.equal(Number(offer.price), product.price, `${product.sku} offer price`);
            assert.equal(offer.priceCurrency, 'USD');

            const shipping = offer.shippingDetails;
            assert.equal(shipping['@type'], 'OfferShippingDetails');
            assert.equal(shipping.name, 'USPS Ground');
            assert.equal(shipping.shippingDestination['@type'], 'DefinedRegion');
            assert.equal(shipping.shippingDestination.addressCountry, 'US');
            assert.equal(shipping.shippingRate['@type'], 'MonetaryAmount');
            assert.equal(shipping.shippingRate.currency, 'USD');
            assert.equal(Number(shipping.shippingRate.value), rateForProduct(product, rates), `${product.sku} shipping rate`);
            assert.equal(shipping.deliveryTime['@type'], 'ShippingDeliveryTime');
            assertTime(`${product.sku} handlingTime`, shipping.deliveryTime.handlingTime, rates.handling);
            assertTime(`${product.sku} transitTime`, shipping.deliveryTime.transitTime, rates.transit);

            assertOfferReturnReference(offer, product.sku);
            assert.equal(
                JSON.stringify(productLd).includes('"@type":"MerchantReturnPolicy"'),
                false,
                `${rel} does not embed a full MerchantReturnPolicy`
            );
        }

        for (const crumbs of blocks.filter((block) => block['@type'] === 'BreadcrumbList')) {
            const items = crumbs.itemListElement;
            assert.equal(items.length, 3);
            assert.deepEqual(items.map((item) => item.position), [1, 2, 3]);
            assert.equal(items[0].name, 'Home');
            assert.equal(items[0].item, 'https://slatesafe.com/');
            assert.equal(items[1].name, 'Products');
            assert.equal(items[1].item, 'https://slatesafe.com/products.html');
            assert.equal(items[2].name, productLdName(products));
            assert.equal(items[2].item, products[0].url);
            for (const item of items) {
                assert.equal(item['@type'], 'ListItem');
                assert.match(item.item, /^https:\/\/slatesafe\.com\//);
            }
        }
    }
    assert.equal(canonicalOffers, 2);
});

function productLdName(products) {
    assert.equal(products.length, 1);
    return products[0].name;
}

const CABLE_PRODUCT_NAME = 'Flat USB-C Ribbon Cable, 90° Right-Angle FPC Extension (20cm)';

test('cable product name matches the PDP H1 in JSON-LD and the catalog', () => {
    const rel = 'product/flat-90-degree-usb-c-ribbon-extension-cable/index.html';
    const html = read(rel);
    const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/);
    assert.ok(h1, 'cable PDP has an H1');
    assert.equal(h1[1], CABLE_PRODUCT_NAME);

    const blocks = jsonLdBlocks(html, rel);
    const productLd = offersFrom(blocks)[0];
    assert.equal(productLd.name, CABLE_PRODUCT_NAME);
    const crumbs = blocks.find((block) => block['@type'] === 'BreadcrumbList');
    assert.equal(crumbs.itemListElement[2].name, CABLE_PRODUCT_NAME);
    const visibleCrumb = html.match(/<span class="text-gray-900 dark:text-gray-300">([^<]+)<\/span>/);
    assert.equal(visibleCrumb[1], CABLE_PRODUCT_NAME);

    const cable = catalog().get('CAB-RA20CM-MF-BLK-V1');
    assert.equal(cable.title, CABLE_PRODUCT_NAME);
    assert.equal(cable.price, 11.99);
    assert.equal(cable.sku, 'CAB-RA20CM-MF-BLK-V1');
    assert.equal(cable.handle, 'flat-90-degree-usb-c-ribbon-extension-cable');
    assert.equal(cable.url, 'https://slatesafe.com/product/flat-90-degree-usb-c-ribbon-extension-cable/');
    assert.equal(cable.stripePaymentLink, 'https://buy.stripe.com/00w14ncfc6EN2574tP1Fe00');

    const listing = read('products.html');
    assert.match(
        listing,
        /<h3[^>]*>Flat USB-C Ribbon Cable, 90° Right-Angle FPC Extension \(20cm\)<\/h3>/
    );

    // Cart and analytics titles are product.title. Checkout sessions send a
    // Price ID and do not set a line-item name, so no separate short name.
    const cartSource = read('cart.js');
    assert.match(cartSource, /title: product\.title/);
    assert.equal(cartSource.includes('shortTitle'), false);
    assert.equal(cartSource.includes('cartTitle'), false);
    const checkoutSource = read('worker/src/checkout.js');
    assert.equal(checkoutSource.includes('product_data'), false);
    assert.match(checkoutSource, /price,\s*quantity: item\.qty,\s*metadata: \{ sku: item\.sku \}/);
});

test('policy page titles match the About and Contact pattern', () => {
    const about = read('about.html').match(/<title>([^<]+)<\/title>/)[1];
    const contact = read('contact.html').match(/<title>([^<]+)<\/title>/)[1];
    assert.equal(about, 'About | SlateSafe');
    assert.equal(contact, 'Contact | SlateSafe');

    const expected = {
        'returns.html': '30-Day Returns | SlateSafe',
        'terms.html': 'Terms of Service | SlateSafe',
        'shipping-policy.html': 'Shipping Policy: Free Kit Shipping, $5.75 Cable-Only Orders | SlateSafe'
    };
    const shippingRates = policyShipping(read('shipping-policy.html'));
    assert.equal(shippingRates.kit, 0);
    assert.equal(shippingRates.cable, 5.75);
    assert.match(expected['shipping-policy.html'], /Free Kit Shipping/);
    assert.match(expected['shipping-policy.html'], /\$5\.75 Cable/);

    for (const [rel, title] of Object.entries(expected)) {
        const html = read(rel);
        const titles = html.match(/<title>([^<]+)<\/title>/g);
        const ogTitles = html.match(/property="og:title" content="([^"]+)"/g);
        assert.equal(titles.length, 1, rel);
        assert.equal(ogTitles.length, 1, rel);
        assert.equal(html.match(/<title>([^<]+)<\/title>/)[1], title, rel);
        assert.equal(html.match(/property="og:title" content="([^"]+)"/)[1], title, rel);
        assert.equal(html.includes('SlateSafe - Modern Tablet Solutions'), false, rel);
    }
});

function extractFunction(source, name) {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `product.html defines ${name}`);
    let depth = 0;
    let opened = false;
    for (let i = start; i < source.length; i++) {
        const ch = source[i];
        if (ch === '{') {
            depth += 1;
            opened = true;
        } else if (ch === '}') {
            depth -= 1;
            if (opened && depth === 0) return source.slice(start, i + 1);
        }
    }
    assert.fail(`product.html ${name} is missing its closing brace`);
}

function renderProductHtmlJsonLd(product) {
    const html = read('product.html');
    const ldSrc = extractFunction(html, 'slatesafeProductJsonLd');
    const writeSrc = extractFunction(html, 'writeProductJsonLd');
    const scripts = [];
    const document = {
        getElementById(id) {
            return scripts.find((el) => el.id === id) || null;
        },
        createElement() {
            return { type: '', id: '', textContent: '' };
        },
        head: {
            appendChild(el) {
                scripts.push(el);
            }
        }
    };
    const run = new Function(
        'document',
        'product',
        `${ldSrc}\n${writeSrc}\nwriteProductJsonLd(product);`
    );
    run(document, product);
    assert.equal(scripts.length, 1, `${product.handle} writes one JSON-LD script`);
    assert.equal(scripts[0].type, 'application/ld+json');
    assert.equal(scripts[0].id, 'product-jsonld');
    let parsed;
    try {
        parsed = JSON.parse(scripts[0].textContent);
    } catch (err) {
        assert.fail(`${product.handle} JSON-LD is not valid JSON: ${err.message}`);
    }
    return parsed;
}

test('product.html JSON-LD for each handle has mpn and brand and no gtin', () => {
    const data = JSON.parse(read('products.json'));
    assert.equal(data.products.length, 2);
    const staticBySku = new Map();
    for (const rel of CANONICAL_PRODUCT_PAGES) {
        const productLd = offersFrom(jsonLdBlocks(read(rel), rel))[0];
        staticBySku.set(productLd.sku, productLd);
    }

    for (const product of data.products) {
        const ld = renderProductHtmlJsonLd(product);
        const staticLd = staticBySku.get(product.sku);
        assert.ok(staticLd, `${product.handle} matches a static product page`);
        assert.equal(ld['@context'], 'https://schema.org/');
        assert.equal(ld['@type'], 'Product');
        assert.equal(ld.sku, product.sku);
        assert.equal(ld.mpn, product.mpn);
        assert.equal(ld.mpn, staticLd.mpn);
        assert.deepEqual(ld.brand, { '@type': 'Brand', name: 'SlateSafe' });
        assert.equal(ld.name, product.title);
        assert.equal(ld.name, staticLd.name);
        assert.equal(ld.url, product.url);
        assert.equal(ld.url, staticLd.url);
        assert.equal(ld.description, product.description);
        assert.equal(ld.image, undefined, `${product.handle} does not add a schema image`);
        assert.equal(ld.gtin, undefined);
        assert.equal(ld.gtin13, undefined);
        assert.equal(
            Object.keys(ld).some((key) => key.toLowerCase().includes('gtin')),
            false
        );
        assert.equal(JSON.stringify(ld).toLowerCase().includes('gtin'), false);
        assert.deepEqual(ld.offers, staticLd.offers, `${product.sku} offer matches the static page`);
    }
});
