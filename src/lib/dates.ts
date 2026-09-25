const DAY = 86400;

export function dateToEpoch(d: string): number {
    return Date.parse(`${d}T00:00:00Z`) / 1000;
}

export function epochToDate(epoch: number): string {
    return new Date(epoch * 1000).toISOString().slice(0, 10);
}

/** Local date, matching bash `date '+%Y-%m-%d'`. */
export function todayLocalISO(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDaysISO(iso: string, days: number): string {
    return epochToDate(dateToEpoch(iso) + days * DAY);
}

export function daysAgoISO(days: number): string {
    return addDaysISO(todayLocalISO(), -days);
}

export function minISO(a: string, b: string): string {
    return a < b ? a : b;
}

export function maxISO(a: string, b: string): string {
    return a > b ? a : b;
}

function isLeap(year: number): boolean {
    return year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
}

function daysInMonth(year: number, month: number): number {
    if (month === 2) return isLeap(year) ? 29 : 28;
    if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
    return 31;
}

/**
 * Exact port of the jq month-arithmetic in mangomint-appointments.sh:
 * adds months, clamps the day to the target month's length.
 */
export function addMonthsClamped(iso: string, months: number): string {
    const [year, month, day] = iso.split('-').map(Number);
    const yearOffset = Math.floor((month - 1 + months) / 12);
    const newMonth = ((month - 1 + months) % 12) + 1;
    const newYear = year + yearOffset;
    const dim = daysInMonth(newYear, newMonth);
    const newDay = Math.min(day, dim);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${newYear}-${p(newMonth)}-${p(newDay)}`;
}