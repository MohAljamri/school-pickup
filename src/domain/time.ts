// كل «now» في المشروع ثوانٍ منذ 1970. اليوم والساعة بتوقيت المدرسة.
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parts(now: number, tz: string): Record<string, string> {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  return Object.fromEntries(f.formatToParts(new Date(now * 1000)).map((p) => [p.type, p.value]));
}

export const nowSec = (): number => Math.floor(Date.now() / 1000);

export function localDay(now: number, tz: string): string {
  const p = parts(now, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

export function localHM(now: number, tz: string): string {
  const p = parts(now, tz);
  return `${p.hour}:${p.minute}`;
}

export function localWeekday(now: number, tz: string): number {
  return WEEKDAYS.indexOf(parts(now, tz).weekday!);
}
