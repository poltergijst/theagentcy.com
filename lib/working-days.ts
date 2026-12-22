/** The moment that lies this many working days later. Counts Monday to Friday, without public holidays. */
export function addWorkingDays(from: string, days: number): Date {
  const date = new Date(from);
  for (let left = days; left > 0; ) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (date.getUTCDay() % 6 !== 0) left -= 1;
  }
  return date;
}
