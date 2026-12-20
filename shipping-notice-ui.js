// Site banner, cart line, PDP line, and JSON-LD handling time.
// The schedule is evaluated in the browser from shipping-notice.json.
// ?previewDate=YYYY-MM-DDTHH:MM is an ET local override for this page view
// only. It is not stored and it is not sent to checkout.

import { applyHandlingDays, evaluateShippingNotice, previewInstant } from './shipping-notice.js';

const DISMISS_KEY = 'slatesafe_shipping_notice_dismissed';
const NOTICE_URL = '/shipping-notice.json';

function readDismissed() {
    try {
        return sessionStorage.getItem(DISMISS_KEY) || '';
    } catch (error) {
        return '';
    }
}

function writeDismissed(value) {
    try {
        sessionStorage.setItem(DISMISS_KEY, value);
    } catch (error) {
        // Private mode can block sessionStorage. The banner still closes.
    }
}

function bannerKey(result) {
    const id = result.window && result.window.id ? result.window.id : '';
    return `${id}:${result.state}`;
}

function renderPreview(label) {
    if (!label) return;
    const chip = document.createElement('div');
    chip.setAttribute('data-shipping-preview', '');
    chip.style.cssText = [
        'background:#ffffff',
        'color:#073763',
        'border-bottom:3px solid #e69137',
        'font-size:0.75rem',
        'font-weight:700',
        'letter-spacing:0.01em',
        'line-height:1.3',
        'padding:0.4rem 1rem',
        'text-align:center'
    ].join(';');
    chip.textContent = `Preview: ${label} ET`;
    document.body.insertBefore(chip, document.body.firstChild);
}

function renderBanner(result, previewing) {
    if (!result || result.state === 'none') return;
    const message = typeof result.message === 'string' ? result.message.trim() : '';
    if (!message) return;
    const key = bannerKey(result);
    if (!previewing && readDismissed() === key) return;

    const region = document.createElement('div');
    region.setAttribute('data-shipping-banner', '');
    region.setAttribute('data-shipping-state', result.state);
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', 'Shipping notice');
    region.style.cssText = 'background:#073763;color:#ffffff;border-bottom:3px solid #e69137;';

    const row = document.createElement('div');
    row.style.cssText = 'max-width:80rem;margin:0 auto;padding:0.5rem 0.75rem;display:flex;align-items:center;gap:0.75rem;';

    const text = document.createElement('p');
    text.setAttribute('data-shipping-banner-text', '');
    text.style.cssText = 'flex:1;min-width:0;margin:0;font-size:0.875rem;font-weight:600;line-height:1.4;';
    text.textContent = message;

    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', 'Dismiss shipping notice');
    button.style.cssText = [
        'flex:none',
        'display:inline-flex',
        'align-items:center',
        'justify-content:center',
        'width:2.75rem',
        'height:2.75rem',
        'margin:0',
        'padding:0',
        'border:0',
        'border-radius:0.5rem',
        'background:transparent',
        'color:#ffffff',
        'cursor:pointer'
    ].join(';');
    button.appendChild(dismissIcon());
    button.addEventListener('click', () => {
        if (!previewing) writeDismissed(key);
        region.remove();
    });
    if (!document.getElementById('shipping-notice-focus')) {
        const style = document.createElement('style');
        style.id = 'shipping-notice-focus';
        style.textContent = '[data-shipping-banner] button:focus-visible{outline:2px solid #ffffff;outline-offset:2px;}';
        document.head.appendChild(style);
    }

    row.appendChild(text);
    row.appendChild(button);
    region.appendChild(row);

    const preview = document.querySelector('[data-shipping-preview]');
    if (preview && preview.nextSibling) {
        document.body.insertBefore(region, preview.nextSibling);
    } else if (preview) {
        document.body.appendChild(region);
    } else {
        document.body.insertBefore(region, document.body.firstChild);
    }
}

function dismissIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('d', 'M6 18L18 6M6 6l12 12');
    svg.appendChild(path);
    return svg;
}

function showSlot(element, message) {
    element.textContent = message;
    element.hidden = false;
}

function renderSlots(result) {
    const bannerMessage = result && result.state !== 'none' && typeof result.message === 'string'
        ? result.message.trim()
        : '';
    for (const element of document.querySelectorAll('[data-shipping-notice="cart"]')) {
        if (bannerMessage) showSlot(element, bannerMessage);
    }

    const pdp = result
        && result.state === 'paused'
        && result.window
        && result.window.messages
        && typeof result.window.messages.pdp === 'string'
        ? result.window.messages.pdp.trim()
        : '';
    for (const element of document.querySelectorAll('[data-shipping-notice="pdp"]')) {
        if (pdp) showSlot(element, pdp);
    }
}

let latestHandlingDays = null;

function updateJsonLd(handlingDays) {
    if (!Number.isInteger(handlingDays) || handlingDays < 1) return;
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
        let data;
        try {
            data = JSON.parse(script.textContent);
        } catch (error) {
            continue;
        }
        if (!data || data['@type'] !== 'Product') continue;
        if (applyHandlingDays(data, handlingDays)) {
            script.textContent = JSON.stringify(data);
        }
    }
}

function refreshProductJsonLd() {
    try {
        updateJsonLd(latestHandlingDays);
    } catch (error) {
        // Authored JSON-LD stays in place.
    }
}

window.slatesafeRefreshProductJsonLd = refreshProductJsonLd;

async function main() {
    if (!document.body) return;
    let config;
    try {
        const response = await fetch(new URL(NOTICE_URL, window.location.origin).toString(), { cache: 'no-store' });
        if (!response.ok) return;
        config = await response.json();
    } catch (error) {
        return;
    }

    let now = new Date();
    let previewLabel = '';
    try {
        const preview = previewInstant(window.location.search, config && config.timezone);
        const raw = new URLSearchParams(window.location.search).get('previewDate');
        if (preview && raw) {
            now = preview;
            previewLabel = raw.trim();
        }
    } catch (error) {
        now = new Date();
        previewLabel = '';
    }

    const result = evaluateShippingNotice(config, now);
    latestHandlingDays = result.handlingDays;
    renderPreview(previewLabel);
    renderBanner(result, Boolean(previewLabel));
    renderSlots(result);
    try {
        updateJsonLd(result.handlingDays);
    } catch (error) {
        // Static JSON-LD stays as authored.
    }

    try {
        const detail = {
            state: result.state,
            message: result.message,
            handlingDays: result.handlingDays,
            preview: Boolean(previewLabel)
        };
        if (window.Alpine && typeof Alpine.store === 'function') {
            Alpine.store('shippingNotice', detail);
        } else {
            document.addEventListener('alpine:init', () => {
                if (window.Alpine && typeof Alpine.store === 'function') {
                    Alpine.store('shippingNotice', detail);
                }
            });
        }
    } catch (error) {
        // The banner does not depend on Alpine.
    }
}

main().catch(() => {});
