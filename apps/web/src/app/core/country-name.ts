import type { CountryCode } from '@voyager/contracts';

/** English country names, as the rest of the page is in English. */
const COUNTRY_NAMES = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });

/** A country's English name, or its code when Intl doesn't know it. Shared by the Route and the Viewer Location. */
export function countryName(code: CountryCode): string {
  try {
    return COUNTRY_NAMES.of(code) ?? code;
  } catch {
    // Not a well-formed region code: Intl throws a RangeError rather than fall back.
    return code;
  }
}
