import { CountryCode } from '@voyager/contracts';
import { describe, expect, it } from 'vitest';
import { countryName, countryNameInSentence } from './country-name';

describe('countryNameInSentence: a country as it reads after "in" (#86)', () => {
  it.each([
    ['US', 'the United States'],
    ['GB', 'the United Kingdom'],
    ['AE', 'the United Arab Emirates'],
    ['NL', 'the Netherlands'],
    ['PH', 'the Philippines'],
    ['DO', 'the Dominican Republic'],
    ['KY', 'the Cayman Islands'],
  ])('puts "the" before %s: %s', (code, expected) => {
    expect(countryNameInSentence(CountryCode.parse(code))).toBe(expected);
  });

  it.each([
    ['DE', 'Germany'],
    ['FR', 'France'],
    ['JP', 'Japan'],
    ['CZ', 'Czechia'],
  ])('leaves %s bare: %s', (code, expected) => {
    expect(countryNameInSentence(CountryCode.parse(code))).toBe(expected);
  });
});

describe('countryName', () => {
  it('is the English name of a country Intl knows', () => {
    expect(countryName(CountryCode.parse('BR'))).toBe('Brazil');
  });
});
