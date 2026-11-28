import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
    HANDLING_WEEKDAYS,
    applyHandlingDays,
    evaluateShippingNotice,
    localDateTimeToUtc,
    previewInstant,
    shipByDate
} from './shipping-notice.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ANNOUNCED = 'Order by Dec 23 to ship before our holiday break. Orders placed Dec 24 to Jan 2 ship starting January 3.';
const PAUSED = 'Holiday break: orders placed Dec 24 to Jan 2 ship starting January 3, in the order received. Questions: support@slatesafe.com.';
const PDP = 'Ships starting January 3 (holiday break).';

function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function productionConfig() {
    return JSON.parse(read('shipping-notice.json'));
}

function at(local) {
    const instant = localDateTimeToUtc(local, 'America/New_York');
    assert.ok(instant, local);
    return instant;
}

function stateAt(local, config = productionConfig()) {
    return evaluateShippingNotice(config, at(local));
}

function windowFixture(overrides = {}) {
    return {
        version: 2,
        timezone: 'America/New_York',
        windows: [
            {
                id: 'trip',
                noticeStart: '2026-12-14T00:00',
                orderCutoff: '2026-12-24T00:00',
                pauseStart: '2026-12-27T00:00',
                resumeAt: '2027-01-03T00:00',
                lastShipDate: '2026-12-26',
                backlogCleared: false,
                backlogDays: 0,
                capShipByAtLastShipDate: false,
                messages: {
                    announced: 'Announced notice',
                    paused: 'Paused notice',
                    backlog: 'Backlog notice',
                    pdp: 'PDP notice'
                },
                ...overrides
            }
        ]
    };
}

test('ET offsets differ across DST', () => {
    assert.equal(at('2026-12-24T00:00').toISOString(), '2026-12-24T05:00:00.000Z');
    assert.equal(at('2026-07-15T12:00').toISOString(), '2026-07-15T16:00:00.000Z');
    assert.equal(at('2026-03-08T01:30').toISOString(), '2026-03-08T06:30:00.000Z');
    assert.equal(at('2026-03-08T03:30').toISOString(), '2026-03-08T07:30:00.000Z');
    assert.equal(at('2026-11-01T01:30').toISOString(), '2026-11-01T05:30:00.000Z');
    assert.equal(localDateTimeToUtc('2026-03-08T02:30', 'America/New_York').toISOString(), '2026-03-08T07:30:00.000Z');
});

test('a window that crosses the spring-forward still changes state on local time', () => {
    const config = windowFixture({
        noticeStart: '2026-03-08T00:00',
        orderCutoff: '2026-03-08T03:00',
        pauseStart: '2026-03-10T00:00',
        resumeAt: '2026-03-12T00:00',
        backlogDays: 0
    });
    assert.equal(stateAt('2026-03-07T23:59', config).state, 'none');
    assert.equal(stateAt('2026-03-08T01:30', config).state, 'announced');
    assert.equal(stateAt('2026-03-08T03:00', config).state, 'paused');
});

test('christmas-2026 boundaries in America/New_York', () => {
    const samples = [
        ['2026-12-13T23:59', 'none'],
        ['2026-12-14T00:00', 'announced'],
        ['2026-12-23T23:59', 'announced'],
        ['2026-12-24T00:00', 'paused'],
        ['2027-01-02T23:59', 'paused'],
        ['2027-01-03T00:00', 'none']
    ];
    for (const [local, expected] of samples) {
        const result = stateAt(local);
        assert.equal(result.state, expected, local);
        if (expected === 'none') {
            assert.equal(result.window, null);
            assert.equal(result.message, '');
            assert.equal(result.expectedShipStart, null);
            assert.equal(result.handlingDays, null);
        } else {
            assert.equal(result.window.id, 'christmas-2026');
            assert.equal(result.expectedShipStart.toISOString(), '2027-01-03T05:00:00.000Z');
            assert.equal(result.handlingDays, null);
        }
    }
    assert.equal(stateAt('2026-12-14T00:00').message, ANNOUNCED);
    assert.equal(stateAt('2026-12-23T23:59').message, ANNOUNCED);
    assert.equal(stateAt('2026-12-24T00:00').message, PAUSED);
    assert.equal(stateAt('2027-01-02T23:59').message, PAUSED);
    assert.equal(stateAt('2026-12-24T00:00').window.messages.pdp, PDP);
});

test('production config keeps the approved window and does not cap ship-by', () => {
    const config = productionConfig();
    assert.equal(config.version, 2);
    assert.equal(config.timezone, 'America/New_York');
    assert.equal(config.windows.length, 1);
    const trip = config.windows[0];
    assert.equal(trip.id, 'christmas-2026');
    assert.equal(trip.noticeStart, '2026-12-14T00:00');
    assert.equal(trip.orderCutoff, '2026-12-24T00:00');
    assert.equal(trip.pauseStart, '2026-12-27T00:00');
    assert.equal(trip.resumeAt, '2027-01-03T00:00');
    assert.equal(trip.lastShipDate, '2026-12-26');
    assert.equal(trip.backlogDays, 0);
    assert.equal(trip.backlogCleared, false);
    assert.equal(trip.capShipByAtLastShipDate, false);
    assert.equal(trip.maxHandlingDays, undefined);
    assert.equal(trip.messages.announced, ANNOUNCED);
    assert.equal(trip.messages.paused, PAUSED);
    assert.equal(trip.messages.pdp, PDP);
    assert.equal(HANDLING_WEEKDAYS, 2);
});

test('the earliest active window wins when windows overlap', () => {
    const config = {
        version: 2,
        timezone: 'America/New_York',
        windows: [
            {
                ...windowFixture().windows[0],
                id: 'later',
                noticeStart: '2026-12-10T00:00',
                orderCutoff: '2026-12-15T00:00',
                messages: { announced: 'later announced', paused: 'later paused', backlog: 'later backlog' }
            },
            {
                ...windowFixture().windows[0],
                id: 'earlier',
                noticeStart: '2026-12-01T00:00',
                orderCutoff: '2026-12-24T00:00',
                messages: { announced: 'earlier announced', paused: 'earlier paused', backlog: 'earlier backlog' }
            }
        ]
    };
    const result = stateAt('2026-12-20T12:00', config);
    assert.equal(result.state, 'announced');
    assert.equal(result.window.id, 'earlier');
    assert.equal(result.message, 'earlier announced');
});

test('a malformed config or a bad window fails safe to none', () => {
    assert.equal(evaluateShippingNotice(null, at('2026-12-20T00:00')).state, 'none');
    assert.equal(evaluateShippingNotice(undefined, at('2026-12-20T00:00')).state, 'none');
    assert.equal(evaluateShippingNotice({ subject: '', description: '' }, at('2026-12-20T00:00')).state, 'none');
    assert.equal(evaluateShippingNotice({ version: 1, timezone: 'America/New_York', windows: [] }, at('2026-12-20T00:00')).state, 'none');
    assert.equal(evaluateShippingNotice({ version: 2, timezone: 'Not/AZone', windows: [] }, at('2026-12-20T00:00')).state, 'none');
    assert.equal(evaluateShippingNotice({ version: 2, timezone: 'America/New_York', windows: 'nope' }, at('2026-12-20T00:00')).state, 'none');
    assert.equal(evaluateShippingNotice({ version: 2, timezone: 'America/New_York', windows: [{ id: 'bad' }] }, at('2026-12-20T00:00')).state, 'none');

    const mixed = windowFixture();
    mixed.windows.push({ id: 'broken', noticeStart: 'not-a-date' });
    mixed.windows[0].id = 'good';
    const result = stateAt('2026-12-20T00:00', mixed);
    assert.equal(result.state, 'announced');
    assert.equal(result.window.id, 'good');
    assert.equal(evaluateShippingNotice(productionConfig(), new Date(NaN)).state, 'none');
    assert.doesNotThrow(() => evaluateShippingNotice(productionConfig(), 'not a date'));
});

test('backlog stays up until it is cleared, then the safety window expires it', () => {
    const open = windowFixture();
    delete open.windows[0].backlogDays;
    open.windows[0].backlogCleared = false;
    assert.equal(stateAt('2027-01-03T00:00', open).state, 'backlog');
    assert.equal(stateAt('2027-01-16T23:59', open).state, 'backlog');
    assert.equal(stateAt('2027-01-16T23:59', open).message, 'Backlog notice');
    assert.equal(stateAt('2027-01-17T00:00', open).state, 'none');

    const cleared = windowFixture();
    delete cleared.windows[0].backlogDays;
    cleared.windows[0].backlogCleared = true;
    assert.equal(stateAt('2027-01-04T12:00', cleared).state, 'none');

    const off = windowFixture({ backlogDays: 0, backlogCleared: false });
    assert.equal(stateAt('2027-01-03T00:00', off).state, 'none');
    assert.equal(stateAt('2027-01-10T00:00', off).state, 'none');
});

test('christmas-2026 does not render backlog copy from December through January', () => {
    const config = productionConfig();
    const backlog = config.windows[0].messages.backlog;
    const start = at('2026-12-01T00:00').getTime();
    const end = at('2027-01-31T23:00').getTime();
    for (let time = start; time <= end; time += 60 * 60 * 1000) {
        const result = evaluateShippingNotice(config, new Date(time));
        assert.notEqual(result.state, 'backlog');
        assert.notEqual(result.message, backlog);
    }
    const closed = evaluateShippingNotice(config, at('2027-01-03T00:00'));
    assert.equal(closed.state, 'none');
    assert.equal(closed.message, '');
});

test('shipByDate skips weekends and blackout days, and cutoff orders resume plus two weekdays', () => {
    const config = productionConfig();
    assert.equal(shipByDate('2026-11-10T15:00:00.000Z', config), '2026-11-12');
    assert.equal(shipByDate('2026-11-13T15:00:00.000Z', config), '2026-11-17');
    assert.equal(shipByDate('2026-12-23T23:59', config), '2026-12-25');
    assert.ok(shipByDate('2026-12-23T23:59', config) <= '2026-12-26');
    assert.equal(shipByDate('2026-12-24T04:59:00.000Z', config), '2026-12-25');
    assert.equal(shipByDate(at('2026-12-24T00:00'), config), '2027-01-06');
    assert.equal(shipByDate(at('2026-12-24T13:00'), config), '2027-01-06');
    assert.equal(shipByDate(at('2027-01-02T23:59'), config), '2027-01-06');
    assert.equal(shipByDate(at('2027-01-03T00:00'), config), '2027-01-05');
    assert.equal(shipByDate('nope', config), null);
    assert.equal(shipByDate(at('2026-12-24T00:00'), { subject: '' }), null);
});

test('blackout days are skipped for orders placed before the cutoff', () => {
    const config = windowFixture({
        orderCutoff: '2026-12-28T00:00',
        pauseStart: '2026-12-25T00:00',
        resumeAt: '2027-01-03T00:00'
    });
    assert.equal(shipByDate(at('2026-12-23T12:00'), config), '2027-01-04');
    assert.equal(shipByDate(at('2026-12-24T12:00'), config), '2027-01-05');
    assert.equal(shipByDate(at('2026-12-26T12:00'), config), '2027-01-05');
});

test('capShipByAtLastShipDate clamps only pre-break ship-by dates, and stays off unless set', () => {
    const config = productionConfig();
    assert.equal(shipByDate(at('2026-12-21T12:00'), config), '2026-12-23');
    assert.equal(shipByDate(at('2026-12-22T12:00'), config), '2026-12-24');
    assert.equal(shipByDate(at('2026-12-23T12:00'), config), '2026-12-25');

    const capped = windowFixture({
        lastShipDate: '2026-12-22',
        capShipByAtLastShipDate: true
    });
    assert.equal(shipByDate(at('2026-12-21T12:00'), capped), '2026-12-22');
    assert.equal(shipByDate(at('2026-12-23T12:00'), capped), '2026-12-25');
    assert.equal(shipByDate(at('2026-12-24T00:00'), capped), '2027-01-06');

    const overlap = {
        version: 2,
        timezone: 'America/New_York',
        windows: [
            {
                ...windowFixture().windows[0],
                id: 'cap-window',
                lastShipDate: '2026-12-22',
                capShipByAtLastShipDate: true,
                pauseStart: '2026-12-27T00:00'
            },
            {
                ...windowFixture().windows[0],
                id: 'blackout-window',
                noticeStart: '2026-12-01T00:00',
                orderCutoff: '2026-12-21T12:00',
                pauseStart: '2026-12-22T00:00',
                resumeAt: '2026-12-23T00:00',
                capShipByAtLastShipDate: false
            }
        ]
    };
    assert.equal(shipByDate(at('2026-12-20T12:00'), overlap), '2026-12-23');

    const uncapped = windowFixture({
        lastShipDate: '2026-12-22',
        capShipByAtLastShipDate: false
    });
    assert.equal(shipByDate(at('2026-12-21T12:00'), uncapped), '2026-12-23');
});

test('previewDate is an ET local instant and is ignored when it is invalid', () => {
    assert.equal(previewInstant('?previewDate=2026-12-24T00:00', 'America/New_York').toISOString(), '2026-12-24T05:00:00.000Z');
    assert.equal(previewInstant('', 'America/New_York'), null);
    assert.equal(previewInstant('?previewDate=2026-12-24T00:00Z', 'America/New_York'), null);
    assert.equal(previewInstant('?other=1', 'America/New_York'), null);
});

test('applyHandlingDays updates JSON-LD only when maxHandlingDays is set', () => {
    const offer = () => ({
        '@type': 'Product',
        offers: {
            shippingDetails: {
                deliveryTime: {
                    handlingTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 2, unitCode: 'DAY' }
                }
            }
        }
    });
    const untouched = offer();
    assert.equal(applyHandlingDays(untouched, null), false);
    assert.equal(untouched.offers.shippingDetails.deliveryTime.handlingTime.maxValue, 2);

    const raised = offer();
    assert.equal(applyHandlingDays(raised, 5), true);
    assert.equal(raised.offers.shippingDetails.deliveryTime.handlingTime.minValue, 1);
    assert.equal(raised.offers.shippingDetails.deliveryTime.handlingTime.maxValue, 5);

    const withMax = windowFixture({ maxHandlingDays: 5 });
    assert.equal(stateAt('2026-12-24T00:00', withMax).handlingDays, 5);
    assert.equal(stateAt('2026-12-13T00:00', withMax).handlingDays, null);
});

test('shipping-policy states the holiday break, and pages wire the evaluator', () => {
    const policy = read('shipping-policy.html');
    assert.equal(
        policy.split('During our holiday break (Dec 24 to Jan 2), orders ship starting January 3.').length - 1,
        1
    );
    assert.match(policy, /prepared for shipment within <strong>1-2 business days<\/strong>/);

    const pages = execFileSync('git', ['ls-files', '*.html'], { cwd: ROOT, encoding: 'utf8' })
        .split('\n')
        .filter(Boolean);
    let footers = 0;
    for (const rel of pages) {
        const html = read(rel);
        if (!html.includes('<footer')) continue;
        footers += 1;
        assert.match(html, /src="\/shipping-notice-ui\.js"/, `${rel} loads the notice module`);
        assert.match(html, /data-shipping-notice="cart"/, `${rel} has a cart notice`);
        const cartAt = html.indexOf('data-shipping-notice="cart"');
        const checkoutAt = html.indexOf('$store.cart.checkout()');
        assert.ok(cartAt > 0 && cartAt < checkoutAt, `${rel} cart notice is above checkout`);
    }
    assert.ok(footers >= 11, 'footer pages include the notice');

    for (const rel of [
        'product/tablet-enclosure-kit-samsung-tab-a9/index.html',
        'product/flat-90-degree-usb-c-ribbon-extension-cable/index.html',
        'product.html'
    ]) {
        const html = read(rel);
        const buy = html.indexOf('@click="buyNow()"');
        const pdp = html.indexOf('data-shipping-notice="pdp"', buy);
        const note = html.indexOf('United States shipping only', buy);
        assert.ok(buy > 0 && pdp > buy && pdp < note, `${rel} PDP line is under Buy and near the US-only note`);
    }

    assert.equal(read('shipping-notice-ui.js').includes('sessionStorage'), true);
    assert.equal(read('shipping-notice-ui.js').includes('localStorage'), false);
    assert.equal(read('worker/src/checkout.js').includes('previewDate'), false);
    assert.equal(read('shipping-notice.js').includes('christmas-2026'), false);
    assert.equal(read('shipping-notice.js').includes('2026-12-24'), false);
});
