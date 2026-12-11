/**
 * Converts Trade Server `Session` entries into a TradingView session string
 * (e.g. "0900-1700:23456"). The datafeed passes quote sessions (`Symbol.q`), since
 * those reflect when price data exists; trade sessions (`Symbol.t`) only gate
 * order execution. See:
 * https://www.tradingview.com/charting-library-docs/latest/connecting_data/time-and-sessions/Trading-Sessions
 */

import type { Session } from '../schema/public-api/types.gen';

const DAY_NUMBERS: Record<Session['d'], number> = {
    Sun: 1,
    Mon: 2,
    Tue: 3,
    Wed: 4,
    Thu: 5,
    Fri: 6,
    Sat: 7,
};

// Source times are HH:MM:SS (e.g. "09:00:00", "24:00:00"); TradingView wants HHMM.
const TIME_PATTERN = /^(\d{2}):(\d{2})(?::\d{2})?$/;

function toTradingViewTime(time: string): string {
    const match = TIME_PATTERN.exec(time);
    if (!match) {
        throw new Error(`Invalid session time "${time}", expected HH:MM[:SS]`);
    }
    return `${match[1]}${match[2]}`;
}

function toTradingViewDay(d: string): number {
    const day = DAY_NUMBERS[d as Session['d']];
    if (day === undefined) {
        throw new Error(`Invalid session day "${d}"`);
    }
    return day;
}

export function buildSessionString(sessions: Session[]): string {
    const rangesByDay = new Map<number, string[]>();
    for (const { d, s, e } of sessions) {
        const day = toTradingViewDay(d);
        const range = `${toTradingViewTime(s)}-${toTradingViewTime(e)}`;
        const ranges = rangesByDay.get(day);
        if (ranges) {
            ranges.push(range);
        } else {
            rangesByDay.set(day, [range]);
        }
    }

    // Group days that share the exact same set of time ranges into one segment,
    // so e.g. Mon-Fri with identical hours collapse to a single "HHMM-HHMM:23456" chunk.
    const daysByRangesKey = new Map<string, number[]>();
    for (const [day, ranges] of rangesByDay) {
        const key = ranges.join(',');
        const days = daysByRangesKey.get(key);
        if (days) {
            days.push(day);
        } else {
            daysByRangesKey.set(key, [day]);
        }
    }

    return Array.from(daysByRangesKey.entries())
        .map(([rangesKey, days]) => `${rangesKey}:${days.sort((a, b) => a - b).join('')}`)
        .join('|');
}

/**
 * Days of the week in a session string built by `buildSessionString`, numbered as
 * `Date.prototype.getUTCDay` (0 = Sunday). The string itself uses TradingView numbering (1 = Sunday).
 */
export function sessionDays(session: string): ReadonlySet<number> {
    const days = new Set<number>();
    for (const segment of session.split('|')) {
        for (const digit of segment.split(':')[1] ?? '') {
            days.add(Number(digit) - 1);
        }
    }
    return days;
}
