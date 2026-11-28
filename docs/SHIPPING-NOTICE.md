# Shipping notice

`shipping-notice.json` at the site root schedules a shipping break. `shipping-notice.js` is the evaluator. It has no DOM. The browser, the checkout worker, and any other repo import the same file.

The page reads the JSON and compares it to the clock in `America/New_York`. The banner, the product line, and the cart line turn on and off in the browser. Changing a date does not require a CSS rebuild or a worker deploy. Edit the JSON, merge it, and the next page load follows the new schedule.

## Schedule a trip

1. Add or edit a window in `shipping-notice.json`.
2. Merge to the default branch. GitHub Pages serves the file. That is the whole release for the notice itself.
3. Leave `backlogDays` at `0` when the notice should end at `resumeAt`. Set it above `0` (the default, when the field is omitted, is 14) to keep a backlog message after shipping resumes. Set `backlogCleared` to `true` once that backlog is packed. The notice still ends `backlogDays` after `resumeAt` if it was never marked cleared.

Do not promise a delivery date. Say when orders ship.

## Window fields

Datetimes are local ISO values with no `Z` and no offset, interpreted in `timezone`.

| Field | Role |
| --- | --- |
| `noticeStart` | Banner starts. Orders still ship before the break. State `announced`. |
| `orderCutoff` | State becomes `paused`. Orders paid at or after this instant ship starting `resumeAt`. |
| `pauseStart` | First blackout day for the ship-by calculation. |
| `resumeAt` | Paused state ends. Shipping starts again. |
| `lastShipDate` | Optional calendar date. Used only when `capShipByAtLastShipDate` is `true`. |
| `capShipByAtLastShipDate` | Optional, default `false`. When `true`, a pre-cutoff ship-by date that falls after `lastShipDate` and still before `pauseStart` is clamped to `lastShipDate`. |
| `backlogDays` | Days after `resumeAt` to keep the backlog message. `0` means no backlog message. Omit the field for 14 days. |
| `backlogCleared` | `true` hides the backlog message early. |
| `maxHandlingDays` | Optional. When the window is on the page, product JSON-LD handling time uses this max. Omit it to leave the static 1–2 days. |
| `messages.announced` / `paused` / `backlog` | Banner, cart, and Checkout text for that state. |
| `messages.pdp` | Short line under Buy, paused state only. |

Overlapping windows: the one with the earliest `noticeStart` wins. A window with bad dates is skipped. A config that cannot be read resolves to no notice, and the page still loads.

## Ship-by date

`shipByDate(paidAt, config)` returns `YYYY-MM-DD` in the config timezone, or `null`.

- Normally the date is the payment's local calendar date plus two weekdays. Weekends are skipped.
- Blackout days, from `pauseStart`'s calendar date through the day before `resumeAt`, are skipped too.
- A payment at or after `orderCutoff` and before `resumeAt` does not use that walk. Its ship-by date is two weekdays after the first weekday on or after `resumeAt`.

For `christmas-2026`, an order paid on or after the cutoff ships by Wednesday, January 6, 2027. The configured `resumeAt` is `2027-01-03T00:00`. January 3, 2027 falls on a Sunday. Whether shipping resumes that Sunday or on Monday, January 4 is still for Chris to confirm. Until he does, the JSON stays on January 3. `capShipByAtLastShipDate` is `false` for this window.

## Preview

Add `?previewDate=YYYY-MM-DDTHH:MM` to any page. The value is an `America/New_York` local time. It overrides "now" for the banner, the product line, and JSON-LD on that view. A `Preview: <date> ET` chip stays visible. The value is not saved. Checkout ignores it and uses the real clock.

- Before the notice: <https://slatesafe.com/?previewDate=2026-12-13T23:59>
- Announced: <https://slatesafe.com/?previewDate=2026-12-14T00:00>
- Last announced minute: <https://slatesafe.com/?previewDate=2026-12-23T23:59>
- Paused: <https://slatesafe.com/?previewDate=2026-12-24T00:00>
- Last paused minute: <https://slatesafe.com/?previewDate=2027-01-02T23:59>
- Notice off: <https://slatesafe.com/?previewDate=2027-01-03T00:00>
- Kit, paused line: <https://slatesafe.com/product/tablet-enclosure-kit-samsung-tab-a9/?previewDate=2026-12-24T00:00>
- Cable, paused line: <https://slatesafe.com/product/flat-90-degree-usb-c-ribbon-extension-cable/?previewDate=2026-12-24T00:00>

An invalid `previewDate` is ignored.

## Checkout

In session mode the worker fetches `https://slatesafe.com/shipping-notice.json`, keeps it for 60 seconds, and evaluates it with the real time. When the state is not `none`, the Checkout Session gets `custom_text.submit.message` (500 characters max) and metadata `shipping_notice_id` and `shipping_notice_state`. Announced and paused use those banner sentences. If the fetch fails, checkout still starts and those fields are omitted. Prices, Price IDs, and the 575-cent cable rate are unchanged.

Payment Links mode does not call the worker. Before a rollback to `mode: 'payment_links'`, set the same sentence as custom text on the Stripe Payment Links in the Dashboard.

## JSON-LD

Product pages keep static `OfferShippingDetails` handling time of 1–2 days, which matches the shipping policy. The script rewrites `handlingTime.maxValue` after load only when the active window sets `maxHandlingDays`. Crawlers that do not run JavaScript keep seeing 1–2 days. This holiday window does not set `maxHandlingDays`, so the static JSON-LD stays as authored and stays valid.

## This trip

`christmas-2026` is announced from December 14, 2026, paused from December 24, 2026, and off at January 3, 2027 (`backlogDays` is 0). `messages.backlog` is not shown. The shipping policy page also states, year round: "During our holiday break (Dec 24 to Jan 2), orders ship starting January 3." The customer sentences do not name a weekday. January 3, 2027 is a Sunday, and January 6, 2027 is a Wednesday. Chris has not confirmed whether shipping resumes on that Sunday or on Monday, January 4. The JSON stays on January 3 until he does.
