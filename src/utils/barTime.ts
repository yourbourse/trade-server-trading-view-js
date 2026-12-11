/**
 * Maps Trade Server candle timestamps to TradingView bar times.
 *
 * Trade Server stamps D/W/M bars at midnight in the server timezone. TradingView expects
 * D/W/M bar time to be the trading date at 00:00 UTC, so those bars are moved to their
 * server-timezone calendar date. Intraday bars are passed through unchanged.
 *
 * Dates come only from Intl with an explicit timeZone and from Date.UTC, so the result
 * does not depend on the browser timezone.
 */

import type { CandleInterval } from '../schema/public-api/types.gen.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const DATE_INTERVALS: ReadonlySet<CandleInterval> = new Set<CandleInterval>(['D', 'W', 'M']);

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function getDateFormatter(timeZone: string): Intl.DateTimeFormat {
    let formatter = dateFormatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
        });
        dateFormatters.set(timeZone, formatter);
    }
    return formatter;
}

function isDateInterval(interval: CandleInterval): boolean {
    return DATE_INTERVALS.has(interval);
}

/** Calendar date of `ms` in `timeZone`, as 00:00 UTC of that date. */
export function toUtcDate(ms: number, timeZone: string): number {
    let year = 0;
    let month = 0;
    let day = 0;
    for (const part of getDateFormatter(timeZone).formatToParts(ms)) {
        if (part.type === 'year') {
            year = Number(part.value);
        } else if (part.type === 'month') {
            month = Number(part.value);
        } else if (part.type === 'day') {
            day = Number(part.value);
        }
    }
    return Date.UTC(year, month - 1, day);
}

/**
 * TradingView bar time (ms) for a Trade Server candle timestamp (µs).
 *
 * W/M bars are moved forward to the first day in `sessionDays` (`getUTCDay` numbering):
 * TradingView labels them with the first trading day and looks for the slot of a new
 * realtime bar from it. An empty `sessionDays` leaves the date as is.
 */
export function toBarTime(
    tMicros: number,
    interval: CandleInterval,
    timeZone: string,
    sessionDays: ReadonlySet<number>
): number {
    const ms = Math.floor(tMicros / 1000);
    if (!isDateInterval(interval)) {
        return ms;
    }

    let time = toUtcDate(ms, timeZone);
    if (interval !== 'D' && sessionDays.size > 0) {
        for (let step = 0; step < 6 && !sessionDays.has(new Date(time).getUTCDay()); step++) {
            time += DAY_MS;
        }
    }
    return time;
}

/**
 * How much later than its bar time a Trade Server candle can be stamped. A D/W/M candle stamped at
 * midnight west of UTC is up to 12 hours after its bar time; a day covers every timezone.
 */
export function maxCandleDelayMs(interval: CandleInterval): number {
    return isDateInterval(interval) ? DAY_MS : 0;
}

/**
 * Whether a quote at `quoteTimeMs` belongs to the bar at `barTime` (a time from `toBarTime`).
 * For D/W/M the quote time is moved to its server-timezone date first, so it is compared
 * with the bar on the same scale.
 */
export function isQuoteInsideBar(
    barTime: number,
    quoteTimeMs: number,
    interval: CandleInterval,
    barDurationMs: number | undefined,
    timeZone: string
): boolean {
    const quoteTime = isDateInterval(interval) ? toUtcDate(quoteTimeMs, timeZone) : quoteTimeMs;
    if (quoteTime < barTime) {
        return false;
    }

    if (interval === 'M') {
        const quoteDate = new Date(quoteTime);
        const barDate = new Date(barTime);
        return (
            quoteDate.getUTCFullYear() === barDate.getUTCFullYear() && quoteDate.getUTCMonth() === barDate.getUTCMonth()
        );
    }

    if (!barDurationMs) {
        return false;
    }

    return quoteTime < barTime + barDurationMs;
}
