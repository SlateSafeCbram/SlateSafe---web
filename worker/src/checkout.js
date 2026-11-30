// Checkout Session request checks. Web APIs only, so the same module
// runs in a Worker and under Node's test runner.

import { evaluateShippingNotice } from '../../shipping-notice.js';

export const ALLOWED_ORIGINS = new Set([
    'https://slatesafe.com',
    'https://www.slatesafe.com'
]);

const SKU_PRICE_ENV = {
    'CAB-RA20CM-MF-BLK-V1': 'PRICE_CABLE',
    'ENC-SAM-A9-V1': 'PRICE_KIT'
};

// Stable cart string for the command-deck order parser (command-deck PR #24):
// metadata.cart is "SKU:qty,SKU:qty" using products.json SKUs.
// Kit then cable matches the deck example "ENC-SAM-A9-V1:1,CAB-RA20CM-MF-BLK-V1:2".
const CART_SKU_ORDER = ['ENC-SAM-A9-V1', 'CAB-RA20CM-MF-BLK-V1'];

const KIT_SKU = 'ENC-SAM-A9-V1';
export const MAX_QTY = 10;
const MAX_LINES = 2;
export const MAX_BODY_BYTES = 4096;
export const CLIENT_ERROR = 'Unable to start checkout.';
export const ERROR_CODE = Object.freeze({
    rateLimited: 'rate_limited',
    badRequest: 'bad_request',
    forbiddenOrigin: 'forbidden_origin',
    methodNotAllowed: 'method_not_allowed',
    checkoutFailed: 'checkout_failed',
    rateLimitUnavailable: 'rate_limit_unavailable'
});
export const SUCCESS_URL = 'https://slatesafe.com/order-complete.html?session_id={CHECKOUT_SESSION_ID}';
export const BUY_SUCCESS_URL = `${SUCCESS_URL}&src=buy`;
export const CANCEL_URL = 'https://slatesafe.com/';
export const SHIPPING_NOTICE_URL = 'https://slatesafe.com/shipping-notice.json';
export const SHIPPING_NOTICE_CACHE_MS = 60000;
export const SHIPPING_NOTICE_TIMEOUT_MS = 2000;
export const CUSTOM_TEXT_MAX = 500;

let shippingNoticeCache = null;

export function resetShippingNoticeCache() {
    shippingNoticeCache = null;
}

// Live JSON from the site. A short isolate cache keeps checkout from
// refetching every request. Failures throw so the caller can fail open.
export async function loadShippingNotice(fetchImpl = globalThis.fetch, nowMs = Date.now()) {
    if (shippingNoticeCache && nowMs < shippingNoticeCache.expires) {
        return shippingNoticeCache.config;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SHIPPING_NOTICE_TIMEOUT_MS);
    try {
        const response = await fetchImpl(SHIPPING_NOTICE_URL, {
            cache: 'no-store',
            signal: controller.signal
        });
        if (!response || response.ok !== true) {
            throw new Error('shipping_notice_unavailable');
        }
        const config = await response.json();
        shippingNoticeCache = { config, expires: nowMs + SHIPPING_NOTICE_CACHE_MS };
        return config;
    } finally {
        clearTimeout(timer);
    }
}

export function applyShippingNotice(params, evaluation) {
    if (!evaluation || evaluation.state === 'none' || !evaluation.window) return params;
    const id = evaluation.window.id;
    if (typeof id !== 'string' || !id) return params;
    params.metadata.shipping_notice_id = id.slice(0, CUSTOM_TEXT_MAX);
    params.metadata.shipping_notice_state = String(evaluation.state).slice(0, CUSTOM_TEXT_MAX);
    const message = typeof evaluation.message === 'string' ? evaluation.message.trim() : '';
    if (message) {
        params.custom_text = {
            submit: { message: message.slice(0, CUSTOM_TEXT_MAX) }
        };
    }
    return params;
}

function clientIp(request) {
    const connecting = request.headers.get('cf-connecting-ip');
    if (connecting && connecting.trim()) return connecting.trim();
    return 'unknown';
}

async function sha256Bytes(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return new Uint8Array(digest);
}

function applyCors(headers, origin) {
    if (!ALLOWED_ORIGINS.has(origin)) return;
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key');
    headers.set('Access-Control-Max-Age', '86400');
}

function jsonResponse(status, origin, body) {
    const headers = new Headers({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
    });
    applyCors(headers, origin);
    return new Response(JSON.stringify(body), { status, headers });
}

function fail(status, origin, code) {
    return jsonResponse(status, origin, { error: CLIENT_ERROR, code });
}

export function normalizeItems(body) {
    if (!Array.isArray(body) || body.length < 1 || body.length > MAX_LINES) {
        return null;
    }
    const merged = new Map();
    for (const row of body) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
        const keys = Object.keys(row);
        if (keys.length !== 2 || !Object.prototype.hasOwnProperty.call(row, 'sku') || !Object.prototype.hasOwnProperty.call(row, 'qty')) {
            return null;
        }
        if (typeof row.sku !== 'string' || !Object.prototype.hasOwnProperty.call(SKU_PRICE_ENV, row.sku)) {
            return null;
        }
        if (typeof row.qty !== 'number' || !Number.isInteger(row.qty)) return null;
        merged.set(row.sku, (merged.get(row.sku) || 0) + row.qty);
    }
    if (merged.size < 1 || merged.size > MAX_LINES) return null;
    const items = Array.from(merged.entries())
        .sort((a, b) => CART_SKU_ORDER.indexOf(a[0]) - CART_SKU_ORDER.indexOf(b[0]))
        .map(([sku, qty]) => ({ sku, qty }));
    if (items.some((item) => item.qty < 1 || item.qty > MAX_QTY)) return null;
    return items;
}

function priceIdForSku(sku, env) {
    const name = SKU_PRICE_ENV[sku];
    const value = env && env[name];
    if (typeof value !== 'string' || !/^price_[A-Za-z0-9]+$/.test(value)) return null;
    return value;
}

export function shippingOption(items) {
    const hasKit = items.some((item) => item.sku === KIT_SKU);
    if (hasKit) {
        return {
            shipping_rate_data: {
                type: 'fixed_amount',
                display_name: 'Free shipping',
                fixed_amount: { amount: 0, currency: 'usd' },
                tax_behavior: 'exclusive'
            }
        };
    }
    return {
        shipping_rate_data: {
            type: 'fixed_amount',
            display_name: 'USPS Ground Advantage',
            fixed_amount: { amount: 575, currency: 'usd' },
            tax_behavior: 'exclusive'
        }
    };
}

async function integrationSuffix(seed) {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz';
    const hash = await sha256Bytes(seed);
    let suffix = '';
    for (let i = 0; i < 8; i += 1) {
        suffix += alphabet[hash[i] % 26];
    }
    return suffix;
}

export async function idempotencyKeyFor(origin, items, requested) {
    if (requested) {
        if (!/^[A-Za-z0-9_-]{16,200}$/.test(requested)) return null;
        return requested;
    }
    const canonical = items.map((item) => `${item.sku}:${item.qty}`).join(',');
    const hash = await sha256Bytes(`${origin}|${canonical}`);
    return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Stripe rejects a reused key whose parameters changed. The notice is part
// of the key, so a later state is a new request and an identical retry still matches.
export const STRIPE_IDEMPOTENCY_KEY_MAX = 255;

function noticeKeyPart(evaluation) {
    const state = evaluation && evaluation.state;
    const id = evaluation && evaluation.window && evaluation.window.id;
    if (state && state !== 'none' && typeof id === 'string' && id) {
        return { id, state: String(state) };
    }
    return { id: 'none', state: 'none' };
}

export async function stripeIdempotencyKey(clientKey, evaluation) {
    const part = noticeKeyPart(evaluation);
    const composed = `${clientKey}:${part.id}:${part.state}`;
    if (composed.length <= STRIPE_IDEMPOTENCY_KEY_MAX) return composed;
    const hash = await sha256Bytes(`${part.id}:${part.state}`);
    const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 32);
    const room = STRIPE_IDEMPOTENCY_KEY_MAX - digest.length - 1;
    return `${String(clientKey).slice(0, room)}:${digest}`;
}

export function checkoutSource(url) {
    try {
        return new URL(url).searchParams.get('src') === 'buy' ? 'buy' : 'cart';
    } catch (error) {
        return 'cart';
    }
}

export async function sessionParams(items, env, idempotencyKey, source) {
    const buy = source === 'buy';
    const lineItems = [];
    for (const item of items) {
        const price = priceIdForSku(item.sku, env);
        if (!price) return null;
        // Price ID only. Checkout line items accept metadata next to price,
        // so the deck can read the SKU without price_data or a client amount.
        lineItems.push({
            price,
            quantity: item.qty,
            metadata: { sku: item.sku }
        });
    }
    return {
        mode: 'payment',
        line_items: lineItems,
        automatic_tax: { enabled: true },
        shipping_address_collection: { allowed_countries: ['US'] },
        phone_number_collection: { enabled: true },
        shipping_options: [shippingOption(items)],
        success_url: buy ? BUY_SUCCESS_URL : SUCCESS_URL,
        cancel_url: CANCEL_URL,
        metadata: {
            source: 'slatesafe-cart',
            cart: items.map((item) => `${item.sku}:${item.qty}`).join(','),
            ...(buy ? { checkout: 'buy' } : {})
        },
        integration_identifier: `slatesafe-cart-${await integrationSuffix(idempotencyKey)}`
    };
}

export async function sessionParamsWithNotice(items, env, idempotencyKey, source, evaluation) {
    const params = await sessionParams(items, env, idempotencyKey, source);
    if (!params) return null;
    return applyShippingNotice(params, evaluation);
}

async function readRawBody(request) {
    const declared = Number(request.headers.get('content-length') || 0);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
        return { error: 'too_large' };
    }
    if (!request.body) return { raw: '' };
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BODY_BYTES) {
            try {
                await reader.cancel();
            } catch (error) {
                // The cap already failed the request.
            }
            return { error: 'too_large' };
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return { raw: new TextDecoder().decode(bytes) };
}

// Missing or throwing limiter fails closed. A `success: false` result is 429.
async function checkRateLimit(env, request) {
    const limiter = env && env.CHECKOUT_RATE_LIMITER;
    if (!limiter || typeof limiter.limit !== 'function') {
        return 'unbound';
    }
    try {
        const result = await limiter.limit({ key: clientIp(request) });
        if (!result || result.success !== true) return 'limited';
        return 'ok';
    } catch (error) {
        return 'failed';
    }
}

export function createCheckoutHandler(deps) {
    const getStripe = deps.getStripe;
    const fetchNotice = deps.fetchNotice;
    const now = deps.now;

    return async function handler(request, env) {
        const origin = request.headers.get('origin') || '';
        const method = request.method.toUpperCase();

        if (!ALLOWED_ORIGINS.has(origin)) {
            return fail(403, '', ERROR_CODE.forbiddenOrigin);
        }

        if (method === 'OPTIONS') {
            const headers = new Headers({ 'Cache-Control': 'no-store' });
            applyCors(headers, origin);
            return new Response(null, { status: 204, headers });
        }

        if (method !== 'POST') {
            return fail(405, origin, ERROR_CODE.methodNotAllowed);
        }

        const rate = await checkRateLimit(env, request);
        if (rate === 'limited') {
            return fail(429, origin, ERROR_CODE.rateLimited);
        }
        if (rate !== 'ok') {
            console.error(
                rate === 'unbound' ? 'checkout_rate_limit_unbound' : 'checkout_rate_limit_failed',
                ERROR_CODE.rateLimitUnavailable
            );
            return fail(500, origin, ERROR_CODE.rateLimitUnavailable);
        }

        const contentType = request.headers.get('content-type') || '';
        if (!contentType.toLowerCase().startsWith('application/json')) {
            return fail(400, origin, ERROR_CODE.badRequest);
        }

        let payload;
        try {
            const loaded = await readRawBody(request);
            if (loaded.error) return fail(413, origin, ERROR_CODE.badRequest);
            payload = JSON.parse(loaded.raw || '');
        } catch (error) {
            return fail(400, origin, ERROR_CODE.badRequest);
        }

        const items = normalizeItems(payload);
        if (!items) return fail(400, origin, ERROR_CODE.badRequest);

        const requestedKey = request.headers.get('idempotency-key') || '';
        const clientKey = await idempotencyKeyFor(origin, items, requestedKey);
        if (!clientKey) return fail(400, origin, ERROR_CODE.badRequest);

        // Page preview query is ignored. Checkout always uses the real clock.
        let evaluation;
        try {
            const noticeConfig = fetchNotice ? await fetchNotice() : await loadShippingNotice();
            const clock = typeof now === 'function' ? now() : new Date();
            evaluation = evaluateShippingNotice(noticeConfig, clock);
        } catch (error) {
            evaluation = evaluateShippingNotice(null, new Date());
        }

        const idempotencyKey = await stripeIdempotencyKey(clientKey, evaluation);
        const params = await sessionParamsWithNotice(
            items,
            env,
            idempotencyKey,
            checkoutSource(request.url),
            evaluation
        );
        if (!params) {
            console.error('checkout_misconfigured', ERROR_CODE.checkoutFailed);
            return fail(500, origin, ERROR_CODE.checkoutFailed);
        }

        try {
            const stripe = await getStripe(env);
            const session = await stripe.checkout.sessions.create(params, { idempotencyKey });
            const url = session && session.url;
            if (typeof url !== 'string' || !url.startsWith('https://checkout.stripe.com/')) {
                console.error('checkout_bad_redirect', ERROR_CODE.checkoutFailed);
                return fail(500, origin, ERROR_CODE.checkoutFailed);
            }
            return jsonResponse(200, origin, { url });
        } catch (error) {
            if (error && error.message === 'missing_stripe_key') {
                console.error('checkout_misconfigured', ERROR_CODE.checkoutFailed);
            } else {
                console.error('checkout_failed', ERROR_CODE.checkoutFailed);
            }
            return fail(500, origin, ERROR_CODE.checkoutFailed);
        }
    };
}
