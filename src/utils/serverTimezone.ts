/**
 * Trade Server timezone (IANA name from GET /now). Symbol sessions come in this timezone,
 * and the server stamps D/W/M bars at midnight in it.
 * Falls back to Etc/UTC when the server doesn't report one or the browser doesn't know it.
 */

import type { Timezone } from '../../charting_library/datafeed-api';
import type { AccountService } from '../trade-server-api/rest/AccountService.js';
import { createLogger } from './logger.js';
import { TRADINGVIEW_TIMEZONES } from './tradingViewTimezones.js';

const logger = createLogger({ prefix: '[ServerTimezone]' });

export const DEFAULT_TIMEZONE: Timezone = 'Etc/UTC';

/** Names of UTC itself, mapped to Etc/UTC without relying on the engine's canonicalization. */
const UTC_NAMES: ReadonlySet<string> = new Set(
    ['UTC', 'UCT', 'GMT', 'GMT0', 'Zulu', 'Universal', 'Greenwich'].flatMap((name) => [name, `Etc/${name}`])
);

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days ahead over which a substitute timezone must have the same UTC offsets as the server one. */
const OFFSET_MATCH_DAYS = 366;

function isKnownTimezone(timeZone: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone });
        return true;
    } catch {
        return false;
    }
}

function canonicalTimezone(timeZone: string): string {
    return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** UTC offset of `timeZone` at `ms`, as Intl prints it ("GMT+02:00", "GMT"). */
function utcOffset(timeZone: string, ms: number): string | undefined {
    let formatter = offsetFormatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
        offsetFormatters.set(timeZone, formatter);
    }
    return formatter.formatToParts(ms).find((part) => part.type === 'timeZoneName')?.value;
}

function region(timeZone: string): string {
    return timeZone.split('/')[0] ?? '';
}

/**
 * Reads the server timezone from GET /now. Never throws: any failure returns the
 * Etc/UTC fallback so the chart isn't blocked.
 */
export async function fetchServerTimezone(account: AccountService): Promise<string> {
    try {
        const timezone = (await account.healthCheck())?.timezone;
        if (!timezone) {
            logger.warn(`Server reported no timezone, using ${DEFAULT_TIMEZONE}`);
            return DEFAULT_TIMEZONE;
        }
        if (!isKnownTimezone(timezone)) {
            logger.warn(`Server timezone ${timezone} is unknown to this browser, using ${DEFAULT_TIMEZONE}`);
            return DEFAULT_TIMEZONE;
        }
        logger.info('Server timezone:', timezone);
        return timezone;
    } catch (error: unknown) {
        logger.warn(`Failed to read server timezone from /now, using ${DEFAULT_TIMEZONE}:`, error);
        return DEFAULT_TIMEZONE;
    }
}

/**
 * Symbol timezone for TradingView, which accepts only its own list of zones.
 * In order: the same name; a UTC name → Etc/UTC; a zone with the same canonical name
 * (Asia/Calcutta → Asia/Kolkata); a zone with the same UTC offset at noon UTC on each of the
 * next 366 days, preferring the server's region (Europe/Chisinau → Europe/Athens).
 * Otherwise Etc/UTC: sessions and market status are then shifted by the server offset.
 * Never throws, because onReady waits for this.
 */
export function toChartTimezone(serverTimezone: string): Timezone {
    try {
        const exact = TRADINGVIEW_TIMEZONES.find((timeZone) => timeZone === serverTimezone);
        if (exact) {
            return exact;
        }
        if (UTC_NAMES.has(serverTimezone)) {
            return 'Etc/UTC';
        }

        const known = TRADINGVIEW_TIMEZONES.filter(isKnownTimezone);

        const canonical = canonicalTimezone(serverTimezone);
        const sameCanonical = known.filter((timeZone) => canonicalTimezone(timeZone) === canonical);
        const alias = sameCanonical.find((timeZone) => timeZone === canonical) ?? sameCanonical[0];
        if (alias) {
            logger.info(`Server timezone ${serverTimezone} is shown as its alias ${alias}`);
            return alias;
        }

        const firstNoon = Math.floor(Date.now() / DAY_MS) * DAY_MS + DAY_MS / 2;
        const days = Array.from({ length: OFFSET_MATCH_DAYS }, (_, day) => firstNoon + day * DAY_MS);
        const serverOffsets = days.map((ms) => utcOffset(serverTimezone, ms));
        const sameOffsets = known
            .filter((timeZone) => utcOffset(timeZone, firstNoon) === serverOffsets[0])
            .filter((timeZone) => days.every((ms, day) => utcOffset(timeZone, ms) === serverOffsets[day]));
        const substitute =
            sameOffsets.find((timeZone) => region(timeZone) === region(serverTimezone)) ?? sameOffsets[0];
        if (substitute) {
            logger.info(`Server timezone ${serverTimezone} is shown as ${substitute}, which has the same offsets`);
            return substitute;
        }

        logger.warn(
            `Server timezone ${serverTimezone} has no equivalent among TradingView timezones, using ${DEFAULT_TIMEZONE}`
        );
        return DEFAULT_TIMEZONE;
    } catch (error: unknown) {
        logger.warn(`Failed to choose the chart timezone for ${serverTimezone}, using ${DEFAULT_TIMEZONE}:`, error);
        return DEFAULT_TIMEZONE;
    }
}
