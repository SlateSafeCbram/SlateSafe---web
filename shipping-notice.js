// Scheduled shipping-break evaluator. No DOM.
// An ES module for the browser, the checkout worker, and other repos.
// Datetimes in the config are local times in config.timezone (DST-aware).
// Every date comes from the config. A bad config returns "none" and never throws.

export const DEFAULT_BACKLOG_DAYS = 14;
export const HANDLING_WEEKDAYS = 2;

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function noneResult() {
    return {
        state: 'none',
        window: null,
        message: '',
        expectedShipStart: null,
        handlingDays: null
    };
}

function isValidTimeZone(timeZone) {
    if (typeof timeZone !== 'string' || !timeZone) return false;
    try {
        Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
        return true;
    } catch (error) {
        return false;
    }
}

function isRealDate(year, month, day) {
    const probe = new Date(Date.UTC(year, month - 1, day));
    return probe.getUTCFullYear() === year
        && probe.getUTCMonth() === month - 1
        && probe.getUTCDate() === day;
}

function pad(value) {
    return String(value).padStart(2, '0');
}

function formatParts(instant, timeZone) {
    const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
    const map = {};
    for (const part of dtf.formatToParts(instant)) {
        if (part.type !== 'literal') map[part.type] = part.value;
    }
    let hour = Number(map.hour);
    if (hour === 24) hour = 0;
    return {
        year: Number(map.year),
        month: Number(map.month),
        day: Number(map.day),
        hour,
        minute: Number(map.minute),
        second: Number(map.second)
    };
}

function tzOffsetMinutes(instant, timeZone) {
    const parts = formatParts(instant, timeZone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return (asUtc - instant.getTime()) / 60000;
}

function sameLocal(instant, parts, timeZone) {
    const got = formatParts(instant, timeZone);
    return got.year === parts.year
        && got.month === parts.month
        && got.day === parts.day
        && got.hour === parts.hour
        && got.minute === parts.minute
        && got.second === parts.second;
}

// Local wall time -> UTC instant. Ambiguous fall-back times use the first
// occurrence. A spring-forward gap resolves to the offset after the jump.
export function localDateTimeToUtc(local, timeZone) {
    if (!isValidTimeZone(timeZone) || typeof local !== 'string') return null;
    const match = LOCAL_RE.exec(local.trim());
    if (!match) return null;
    const parts = {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4]),
        minute: Number(match[5]),
        second: match[6] == null ? 0 : Number(match[6])
    };
    if (!isRealDate(parts.year, parts.month, parts.day)) return null;
    if (parts.hour > 23 || parts.minute > 59 || parts.second > 59) return null;

    const utcGuess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const offsetGuess = tzOffsetMinutes(new Date(utcGuess), timeZone);
    const first = new Date(utcGuess - offsetGuess * 60000);
    const offsetAtFirst = tzOffsetMinutes(first, timeZone);
    if (offsetAtFirst === offsetGuess) return first;

    const second = new Date(utcGuess - offsetAtFirst * 60000);
    const firstOk = sameLocal(first, parts, timeZone);
    const secondOk = sameLocal(second, parts, timeZone);
    if (firstOk && secondOk) return first.getTime() <= second.getTime() ? first : second;
    if (secondOk) return second;
    if (firstOk) return first;
    return first.getTime() >= second.getTime() ? first : second;
}

export function previewInstant(search, timeZone) {
    if (typeof search !== 'string' || !search.trim()) return null;
    let params;
    try {
        const query = search.charAt(0) === '?' ? search.slice(1) : search;
        params = new URLSearchParams(query);
    } catch (error) {
        return null;
    }
    const raw = params.get('previewDate');
    if (!raw) return null;
    return localDateTimeToUtc(raw.trim(), timeZone);
}

function calendarDate(instant, timeZone) {
    const parts = formatParts(instant, timeZone);
    return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

function addCalendarDays(ymd, days) {
    const [year, month, day] = ymd.split('-').map(Number);
    const shifted = new Date(Date.UTC(year, month - 1, day + days));
    return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

function isWeekend(ymd) {
    const [year, month, day] = ymd.split('-').map(Number);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return weekday === 0 || weekday === 6;
}

function datePart(local) {
    const match = /^(\d{4}-\d{2}-\d{2})T/.exec(local);
    return match ? match[1] : null;
}

function parseDateOnly(value) {
    if (typeof value !== 'string') return null;
    const match = DATE_RE.exec(value);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isRealDate(year, month, day)) return null;
    return value;
}

function shiftInstant(instant, days, timeZone) {
    const parts = formatParts(instant, timeZone);
    const ymd = `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
    const next = addCalendarDays(ymd, days);
    return localDateTimeToUtc(
        `${next}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`,
        timeZone
    );
}

function asInstant(value) {
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    if (typeof value === 'number') {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    }
    return null;
}

function parseMessages(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const announced = raw.announced;
    const paused = raw.paused;
    const backlog = raw.backlog;
    if (typeof announced !== 'string' || typeof paused !== 'string' || typeof backlog !== 'string') {
        return null;
    }
    const messages = { announced, paused, backlog };
    if (Object.prototype.hasOwnProperty.call(raw, 'pdp')) {
        if (typeof raw.pdp !== 'string') return null;
        messages.pdp = raw.pdp;
    }
    return messages;
}

function parseWindow(raw, timeZone) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
    const messages = parseMessages(raw.messages);
    if (!messages) return null;

    const noticeStart = localDateTimeToUtc(raw.noticeStart, timeZone);
    const orderCutoff = localDateTimeToUtc(raw.orderCutoff, timeZone);
    const pauseStart = localDateTimeToUtc(raw.pauseStart, timeZone);
    const resumeAt = localDateTimeToUtc(raw.resumeAt, timeZone);
    if (!noticeStart || !orderCutoff || !pauseStart || !resumeAt) return null;
    if (noticeStart.getTime() >= orderCutoff.getTime()) return null;
    if (orderCutoff.getTime() >= resumeAt.getTime()) return null;
    if (pauseStart.getTime() > resumeAt.getTime()) return null;

    let backlogDays = DEFAULT_BACKLOG_DAYS;
    if (Object.prototype.hasOwnProperty.call(raw, 'backlogDays')) {
        if (!Number.isInteger(raw.backlogDays) || raw.backlogDays < 0) return null;
        backlogDays = raw.backlogDays;
    }

    let cap = false;
    if (Object.prototype.hasOwnProperty.call(raw, 'capShipByAtLastShipDate')) {
        if (typeof raw.capShipByAtLastShipDate !== 'boolean') return null;
        cap = raw.capShipByAtLastShipDate;
    }

    let maxHandlingDays = null;
    if (raw.maxHandlingDays != null && raw.maxHandlingDays !== '') {
        if (Number.isInteger(raw.maxHandlingDays) && raw.maxHandlingDays >= 1 && raw.maxHandlingDays <= 366) {
            maxHandlingDays = raw.maxHandlingDays;
        }
    }

    const pauseDate = datePart(String(raw.pauseStart).trim());
    const resumeDate = datePart(String(raw.resumeAt).trim());
    if (!pauseDate || !resumeDate) return null;

    return {
        raw,
        id: raw.id,
        messages,
        noticeStart,
        orderCutoff,
        pauseStart,
        resumeAt,
        pauseDate,
        resumeDate,
        lastShipDate: parseDateOnly(raw.lastShipDate),
        cap,
        backlogDays,
        backlogCleared: raw.backlogCleared === true,
        maxHandlingDays
    };
}

function parseConfig(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
    if (config.version !== 2 || !isValidTimeZone(config.timezone)) return null;
    if (!Array.isArray(config.windows)) return null;
    const windows = [];
    for (const entry of config.windows) {
        const parsed = parseWindow(entry, config.timezone);
        if (parsed) windows.push(parsed);
    }
    windows.sort(compareWindows);
    return { timeZone: config.timezone, windows };
}

function compareWindows(a, b) {
    if (a.noticeStart.getTime() !== b.noticeStart.getTime()) {
        return a.noticeStart.getTime() - b.noticeStart.getTime();
    }
    if (a.orderCutoff.getTime() !== b.orderCutoff.getTime()) {
        return a.orderCutoff.getTime() - b.orderCutoff.getTime();
    }
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
}

function stateOf(entry, now, timeZone) {
    const time = now.getTime();
    if (time < entry.noticeStart.getTime()) return null;
    if (time < entry.orderCutoff.getTime()) return 'announced';
    if (time < entry.resumeAt.getTime()) return 'paused';
    if (entry.backlogDays <= 0 || entry.backlogCleared) return null;
    const end = shiftInstant(entry.resumeAt, entry.backlogDays, timeZone);
    if (!end || time >= end.getTime()) return null;
    return 'backlog';
}

function publicWindow(entry) {
    return {
        ...entry.raw,
        messages: { ...entry.messages }
    };
}

function resultFor(entry, state) {
    const message = typeof entry.messages[state] === 'string' ? entry.messages[state] : '';
    return {
        state,
        window: publicWindow(entry),
        message,
        expectedShipStart: entry.resumeAt,
        handlingDays: entry.maxHandlingDays
    };
}

export function evaluateShippingNotice(config, now) {
    try {
        const parsed = parseConfig(config);
        const instant = asInstant(now instanceof Date || typeof now === 'number' ? now : new Date(now));
        if (!parsed || !instant) return noneResult();

        const active = [];
        for (const entry of parsed.windows) {
            const state = stateOf(entry, instant, parsed.timeZone);
            if (state) active.push({ entry, state });
        }
        if (active.length === 0) return noneResult();
        active.sort((a, b) => compareWindows(a.entry, b.entry));
        return resultFor(active[0].entry, active[0].state);
    } catch (error) {
        return noneResult();
    }
}

function blackoutDates(entry) {
    const dates = new Set();
    const end = addCalendarDays(entry.resumeDate, -1);
    if (entry.pauseDate > end) return dates;
    let cursor = entry.pauseDate;
    for (let guard = 0; guard < 400 && cursor <= end; guard += 1) {
        dates.add(cursor);
        cursor = addCalendarDays(cursor, 1);
    }
    return dates;
}

function unionBlackouts(windows) {
    const dates = new Set();
    for (const entry of windows) {
        for (const day of blackoutDates(entry)) dates.add(day);
    }
    return dates;
}

function firstWeekdayOnOrAfter(ymd, blackouts) {
    let cursor = ymd;
    for (let guard = 0; guard < 400; guard += 1) {
        if (!isWeekend(cursor) && !blackouts.has(cursor)) return cursor;
        cursor = addCalendarDays(cursor, 1);
    }
    return null;
}

function addWeekdaysAfter(ymd, count, blackouts) {
    let cursor = ymd;
    let left = count;
    for (let guard = 0; guard < 400 && left > 0; guard += 1) {
        cursor = addCalendarDays(cursor, 1);
        if (isWeekend(cursor) || blackouts.has(cursor)) continue;
        left -= 1;
    }
    return left === 0 ? cursor : null;
}

function paidInstant(paidAt, timeZone) {
    if (paidAt instanceof Date || typeof paidAt === 'number') return asInstant(paidAt);
    if (typeof paidAt !== 'string') return null;
    const trimmed = paidAt.trim();
    if (LOCAL_RE.test(trimmed)) return localDateTimeToUtc(trimmed, timeZone);
    if (DATE_RE.test(trimmed)) return localDateTimeToUtc(`${trimmed}T00:00:00`, timeZone);
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function maybeCap(ship, paid, windows, timeZone, blackouts) {
    const caps = windows.filter((entry) => {
        return entry.cap
            && entry.lastShipDate
            && paid.getTime() >= entry.noticeStart.getTime()
            && paid.getTime() < entry.orderCutoff.getTime();
    });
    if (caps.length === 0) return ship;
    caps.sort(compareWindows);
    const entry = caps[0];
    const paidDate = calendarDate(paid, timeZone);
    if (entry.lastShipDate < paidDate || blackouts.has(entry.lastShipDate)) return ship;
    if (ship > entry.lastShipDate && ship < entry.pauseDate) return entry.lastShipDate;
    return ship;
}

// Payment plus HANDLING_WEEKDAYS, skipping weekends and blackout days
// (pauseStart through the day before resumeAt). A payment on or after
// orderCutoff and before resumeAt is resumeAt plus the same handling:
// the first weekday on or after resumeAt, then HANDLING_WEEKDAYS.
export function shipByDate(paidAt, config) {
    try {
        const parsed = parseConfig(config);
        if (!parsed) return null;
        const paid = paidInstant(paidAt, parsed.timeZone);
        if (!paid) return null;
        const blackouts = unionBlackouts(parsed.windows);
        const cutoff = parsed.windows.filter((entry) => {
            return paid.getTime() >= entry.orderCutoff.getTime()
                && paid.getTime() < entry.resumeAt.getTime();
        });
        if (cutoff.length > 0) {
            cutoff.sort(compareWindows);
            const start = firstWeekdayOnOrAfter(cutoff[0].resumeDate, blackouts);
            if (!start) return null;
            return addWeekdaysAfter(start, HANDLING_WEEKDAYS, blackouts);
        }
        const paidDate = calendarDate(paid, parsed.timeZone);
        const walked = addWeekdaysAfter(paidDate, HANDLING_WEEKDAYS, blackouts);
        if (!walked) return null;
        return maybeCap(walked, paid, parsed.windows, parsed.timeZone, blackouts);
    } catch (error) {
        return null;
    }
}

// Sets OfferShippingDetails handlingTime when a window supplies maxHandlingDays.
// Leaves the offer alone when handlingDays is null. Mutates productLd.
export function applyHandlingDays(productLd, handlingDays) {
    if (!Number.isInteger(handlingDays) || handlingDays < 1) return false;
    const handling = productLd
        && productLd.offers
        && productLd.offers.shippingDetails
        && productLd.offers.shippingDetails.deliveryTime
        && productLd.offers.shippingDetails.deliveryTime.handlingTime;
    if (!handling || handling['@type'] !== 'QuantitativeValue') return false;
    const min = Number(handling.minValue);
    handling.maxValue = handlingDays;
    if (!Number.isFinite(min) || min > handlingDays) handling.minValue = handlingDays;
    return true;
}
