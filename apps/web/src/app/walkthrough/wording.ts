import { CountryCode, type GeoLocation } from '@voyager/contracts';
import { countryName } from '../core/country-name';

/** The small pieces of wording every Lesson builds its sentences from. */

/** "1 Hop", "6 Hops"; "1 was", "2 were". */
export function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "1", "1 and 2", "1, 2 and 3". */
export function listText(items: readonly string[]): string {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export function capitalised(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** A time to a tenth of a ms. */
export function tenthMs(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/** A computed round trip: whole ms, or a tenth of a ms under 10 ms. */
export function roundMs(ms: number): number {
  return ms < 10 ? tenthMs(ms) : Math.round(ms);
}

export const NUMBER = new Intl.NumberFormat('en-US');

/** "Sydney, Australia", "Australia", or `null` when neither is known. */
export function placeName({ city, country }: GeoLocation): string | null {
  const code = CountryCode.safeParse(country);
  const parts = [city, code.success ? countryName(code.data) : country].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(', ');
}
