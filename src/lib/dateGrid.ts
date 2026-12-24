/** Date helpers for the calendar chooser. Dates are "YYYY-MM-DD" in local time. */
const pad = (value: number, size = 2) => String(value).padStart(size, '0');
export const dateKey = (date: Date) => `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
/** Noon avoids days that skip midnight when the clocks change. */
export function parseDateKey(value: string): Date | null {
    const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
    return dateKey(date) === value ? date : null;
}
export function addDays(value: string, days: number): string {
    const date = parseDateKey(value) || new Date();
    date.setDate(date.getDate() + days);
    return dateKey(date);
}
/** Same day in another month, or that month's last day. */
export function addMonths(value: string, months: number): string {
    const date = parseDateKey(value) || new Date();
    const last = new Date(date.getFullYear(), date.getMonth() + months + 1, 0, 12);
    return dateKey(new Date(last.getFullYear(), last.getMonth(), Math.min(date.getDate(), last.getDate()), 12));
}
/** Six weeks, starting on Sunday, that contain the month of `value`. */
export function monthGrid(value: string): string[] {
    const first = addDays(value, 1 - Number(value.slice(8)));
    const start = addDays(first, -(parseDateKey(first)?.getDay() || 0));
    return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}
/** Every quarter hour, "00:00" to "23:45". */
export const QUARTER_HOURS = Array.from({ length: 96 }, (_, index) => `${pad(Math.floor(index / 4))}:${pad((index % 4) * 15)}`);
export const timeLabel = (value: string) => { const [hour, minute] = value.split(':').map(Number); return new Date(2000, 0, 1, hour, minute).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
