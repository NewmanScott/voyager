import type { CountryCode } from '@voyager/contracts';

/** English country names, as the rest of the page is in English. */
const COUNTRY_NAMES = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });

/** A country's English name, or its code when Intl doesn't know it. Shared by the Route and the Origin. */
export function countryName(code: CountryCode): string {
  try {
    return COUNTRY_NAMES.of(code) ?? code;
  } catch {
    // Not a well-formed region code: Intl throws a RangeError rather than fall back.
    return code;
  }
}

/** Names English puts "the" before mid-sentence: "a Probe in the United States", "in the Netherlands". */
const NAMES_WITH_THE = /^(United |Netherlands$|Philippines$|Bahamas$|Gambia$|Maldives$|Comoros$|Seychelles$)|( Islands| Republic| Emirates)$/;

/** A country's English name as it reads after "in": with "the" where English puts one. */
export function countryNameInSentence(code: CountryCode): string {
  const name = countryName(code);
  return NAMES_WITH_THE.test(name) ? `the ${name}` : name;
}
