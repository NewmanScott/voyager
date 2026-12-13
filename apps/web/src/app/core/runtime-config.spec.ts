import { parseRuntimeConfig, runtimeConfigFromEnv } from './runtime-config';

describe('runtimeConfigFromEnv (build time)', () => {
  it('takes the API base URL from API_BASE_URL', () => {
    expect(runtimeConfigFromEnv({ API_BASE_URL: 'https://voyager-api.onrender.com' })).toEqual({
      apiBaseUrl: 'https://voyager-api.onrender.com',
    });
  });

  it('drops a trailing slash so paths can be appended', () => {
    expect(runtimeConfigFromEnv({ API_BASE_URL: 'http://localhost:3000/' }).apiBaseUrl).toBe(
      'http://localhost:3000',
    );
  });

  it('fails the build when API_BASE_URL is missing or not an http(s) URL', () => {
    expect(() => runtimeConfigFromEnv({})).toThrow(/API_BASE_URL/);
    expect(() => runtimeConfigFromEnv({ API_BASE_URL: 'voyager-api' })).toThrow(/API_BASE_URL/);
    expect(() => runtimeConfigFromEnv({ API_BASE_URL: 'ftp://voyager.example' })).toThrow(
      /API_BASE_URL/,
    );
  });
});

describe('parseRuntimeConfig (start-up)', () => {
  it('accepts the config.json written at build time', () => {
    expect(parseRuntimeConfig({ apiBaseUrl: 'https://voyager-api.onrender.com' })).toEqual({
      apiBaseUrl: 'https://voyager-api.onrender.com',
    });
  });

  it('rejects a config.json without a usable apiBaseUrl', () => {
    expect(() => parseRuntimeConfig({})).toThrow(/apiBaseUrl/);
    expect(() => parseRuntimeConfig({ apiBaseUrl: 'not a url' })).toThrow(/apiBaseUrl/);
  });
});
