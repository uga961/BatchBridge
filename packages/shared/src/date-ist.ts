import { BUSINESS_TIMEZONE } from './constants.js';
import type { MondayCutoffMode } from './enums.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Formats an instant into YYYY-MM-DD in Asia/Kolkata.
 */
export function toIstDateString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

/**
 * Formats an instant into HH:mm:ss in Asia/Kolkata.
 */
export function toIstTimeString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: BUSINESS_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return formatter.format(date);
}

/**
 * Parses YYYY-MM-DD into a UTC midnight Date after validating calendar validity.
 */
export function parseDateString(dateStr: string): Date {
  if (!DATE_REGEX.test(dateStr)) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  const [yStr, mStr, dStr] = dateStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date: ${dateStr}`);
  }
  return parsed;
}

/**
 * Returns ISO weekday (1 = Monday ... 7 = Sunday) for a YYYY-MM-DD date.
 */
export function getIsoWeekday(dateStr: string): number {
  const d = parseDateString(dateStr);
  const day = d.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  return day === 0 ? 7 : day;
}

/**
 * Returns true if the YYYY-MM-DD date falls on Monday through Friday.
 */
export function isOperatingWeekday(dateStr: string): boolean {
  const isoDay = getIsoWeekday(dateStr);
  return isoDay >= 1 && isoDay <= 5;
}

/**
 * Adds calendar days to a YYYY-MM-DD date string.
 */
export function addDaysToDateString(dateStr: string, deltaDays: number): string {
  const d = parseDateString(dateStr);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Computes signed calendar day difference (a - b) in days.
 */
export function diffDays(aDateStr: string, bDateStr: string): number {
  const a = parseDateString(aDateStr).getTime();
  const b = parseDateString(bDateStr).getTime();
  return Math.round((a - b) / (24 * 60 * 60 * 1000));
}

/**
 * Returns all operating weekdays (Mon-Fri) inclusive between startDate and endDate.
 */
export function getOperatingWeekdaysInRange(
  startDate: string,
  endDate: string,
): string[] {
  if (diffDays(endDate, startDate) < 0) {
    throw new Error('endDate must be on or after startDate');
  }
  const result: string[] = [];
  let cursor = startDate;
  while (diffDays(endDate, cursor) >= 0) {
    if (isOperatingWeekday(cursor)) {
      result.push(cursor);
    }
    cursor = addDaysToDateString(cursor, 1);
  }
  return result;
}

/**
 * Returns the previous operating weekday (Mon-Fri) before targetDate.
 */
export function getPreviousOperatingWeekday(targetDate: string): string {
  let cursor = addDaysToDateString(targetDate, -1);
  while (!isOperatingWeekday(cursor)) {
    cursor = addDaysToDateString(cursor, -1);
  }
  return cursor;
}

/**
 * Returns the next operating weekday (Mon-Fri) strictly after targetDate.
 */
export function getNextOperatingWeekday(targetDate: string): string {
  let cursor = addDaysToDateString(targetDate, 1);
  while (!isOperatingWeekday(cursor)) {
    cursor = addDaysToDateString(cursor, 1);
  }
  return cursor;
}

/**
 * Resolves the cutoff/draw date for a target operating weekday D.
 * Tue-Fri always use D-1. Monday uses Friday (PREVIOUS_OPERATING_DAY) or Sunday (PREVIOUS_CALENDAR_DAY).
 */
export function getCutoffCalendarDateForTarget(
  targetOperatingDate: string,
  mondayMode: MondayCutoffMode = 'PREVIOUS_OPERATING_DAY',
): string {
  if (!isOperatingWeekday(targetOperatingDate)) {
    throw new Error(`Target date ${targetOperatingDate} is not an operating weekday`);
  }
  const weekday = getIsoWeekday(targetOperatingDate);
  if (weekday === 1 && mondayMode === 'PREVIOUS_OPERATING_DAY') {
    return addDaysToDateString(targetOperatingDate, -3); // Friday
  }
  return addDaysToDateString(targetOperatingDate, -1);
}

/**
 * Converts a YYYY-MM-DD + HH:mm in Asia/Kolkata to a UTC Date instance.
 */
export function istDateTimeToUtc(dateStr: string, hhMm: string): Date {
  const base = parseDateString(dateStr);
  const match = /^(\d{2}):(\d{2})$/.exec(hhMm);
  if (!match) {
    throw new Error(`Invalid HH:mm time string: ${hhMm}`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Out-of-range HH:mm time string: ${hhMm}`);
  }
  const istEpochMs =
    base.getTime() + (hours * 60 + minutes) * 60 * 1000;
  return new Date(istEpochMs - IST_OFFSET_MS);
}

/**
 * Formats integer paise to INR display string (e.g., 20000 -> "₹200.00", 13050 -> "₹130.50").
 */
export function formatPaiseToInr(paise: number): string {
  if (!Number.isInteger(paise)) {
    throw new Error(`Monetary amount must be integer paise, received: ${paise}`);
  }
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const remPaise = String(abs % 100).padStart(2, '0');
  return `${sign}₹${rupees}.${remPaise}`;
}
