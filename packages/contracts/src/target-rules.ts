import type { ProblemCode } from './problem.js';

/** The problem codes a URL rule can report (security.md §3, api.md §5). All are 400s. */
export type TargetRuleCode = Extract<
  ProblemCode,
  'INVALID_URL' | 'UNSUPPORTED_SCHEME' | 'PORT_NOT_ALLOWED' | 'CREDENTIALS_NOT_ALLOWED'
>;

/**
 * The problem codes a submitted Target can be refused with before its Trace starts: a URL rule
 * (400), or an IP-literal hostname the IP policy blocks (`BLOCKED_DESTINATION`, 422).
 */
export type TargetProblemCode = Extract<ProblemCode, TargetRuleCode | 'BLOCKED_DESTINATION'>;

export interface TargetRulesOptions {
  /** The API's own hostname, rejected as a Target along with every name under it. `null` if unknown. */
  apiHostname: string | null;
}

export type TargetRulesOutcome =
  | {
      ok: true;
      /** The normalised URL: scheme added, fragment dropped, hostname in punycode. */
      url: URL;
      scheme: 'http' | 'https';
      hostname: string;
      /** The hostname is an IPv4 literal: it is the Destination itself and needs no DNS. */
      ipv4Literal: boolean;
    }
  | { ok: false; code: TargetRuleCode; message: string };

export const MAX_TARGET_URL_LENGTH = 2048;

/** `scheme://` at the start. Without one, `https://` is added (so `example.com:8080` is a port). */
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;
/** WHATWG URL writes every IPv4 host (even `0x7f.1` or `2130706433`) as a dotted quad. */
const IPV4_HOST = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
/** One DNS label: letters, digits and inner hyphens, 1–63 characters (RFC 1123). */
const LABEL = /^(?!-)[a-z\d-]{1,63}(?<!-)$/;
const MAX_HOSTNAME_LENGTH = 253;
/** Local, internal and hosting-platform names that are never traced (security.md §3.7). */
const REJECTED_SUFFIXES = ['localhost', 'local', 'internal', 'onrender.com'];

const INVALID = 'The URL could not be read. Check it and try again.';
const TOO_LONG = `The URL is longer than ${MAX_TARGET_URL_LENGTH} characters.`;

function reject(code: TargetRuleCode, message: string): TargetRulesOutcome {
  return { ok: false, code, message };
}

/** `name` is `suffix` itself or any name under it. Both are lowercase, without a trailing dot. */
function isWithin(name: string, suffix: string): boolean {
  return name === suffix || name.endsWith(`.${suffix}`);
}

function withoutTrailingDot(name: string): string {
  return name.endsWith('.') ? name.slice(0, -1) : name;
}

/** Why a hostname that isn't an IP literal can't be a Target, or `null` if it can. */
function hostnameProblem(hostname: string, apiHostname: string | null): string | null {
  const name = withoutTrailingDot(hostname);
  const labels = name.split('.');
  if (name.length > MAX_HOSTNAME_LENGTH || !labels.every((label) => LABEL.test(label))) {
    return `${hostname} is not a valid hostname.`;
  }
  if (labels.length < 2) {
    return `${hostname} is a local name. Enter a full public hostname such as example.com.`;
  }
  const ownHostname = apiHostname === null ? null : withoutTrailingDot(apiHostname.toLowerCase());
  if (REJECTED_SUFFIXES.some((suffix) => isWithin(name, suffix)) || (ownHostname !== null && isWithin(name, ownHostname))) {
    return `${hostname} is a local, internal or hosting-platform name, which Voyager does not trace.`;
  }
  return null;
}

/**
 * Applies the URL rules of security.md §3 to what the Viewer typed. Pure and shared: the browser
 * runs it as a pre-check, and the API runs it again as the authority.
 */
export function checkTargetUrl(input: string, options: TargetRulesOptions): TargetRulesOutcome {
  const trimmed = input.trim();
  if (trimmed.length === 0) return reject('INVALID_URL', INVALID);
  if (trimmed.length > MAX_TARGET_URL_LENGTH) {
    return reject('INVALID_URL', TOO_LONG);
  }
  let url: URL;
  try {
    url = new URL(HAS_SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    // WHATWG URL throws on anything unparseable: that is exactly INVALID_URL.
    return reject('INVALID_URL', INVALID);
  }
  const scheme = url.protocol === 'https:' ? 'https' : url.protocol === 'http:' ? 'http' : null;
  if (scheme === null) return reject('UNSUPPORTED_SCHEME', 'Only http:// and https:// URLs can be traced.');
  // WHATWG URL drops a default port, so any port left is not the default for the scheme.
  if (url.port !== '') return reject('PORT_NOT_ALLOWED', 'Only the default port for http or https can be traced.');
  if (url.username !== '' || url.password !== '') {
    return reject('CREDENTIALS_NOT_ALLOWED', 'Remove the user name and password from the URL.');
  }
  const { hostname } = url;
  if (hostname.startsWith('[')) {
    return reject('INVALID_URL', 'IPv6 addresses cannot be traced. Enter a hostname or an IPv4 address.');
  }
  const ipv4Literal = IPV4_HOST.test(hostname);
  if (!ipv4Literal) {
    const problem = hostnameProblem(hostname, options.apiHostname);
    if (problem !== null) return reject('INVALID_URL', problem);
  }
  url.hash = '';
  if (url.href.length > MAX_TARGET_URL_LENGTH) {
    return reject('INVALID_URL', TOO_LONG);
  }
  return { ok: true, url, scheme, hostname, ipv4Literal };
}
