import { CountryCode, type DnsResult, type FailureCode, type GeoLocation, type GeoPoint, type Hop, type HttpCheck, type Origin, type Target, type Trace, type Warning } from '@voyager/contracts';
import { countryName } from '../core/country-name';
import { httpCheckText } from '../panels/http-check-text';
import { type ClientPhase, isDiscovering, isRunning } from '../trace/client-phase';
import type { DestinationView } from '../trace/trace-store';
import { type DnsFailureLesson, type Ipv4Lesson, failureLesson, failureTeaches } from './failure-lessons';
import { type LimitsLesson, limitsLesson } from './limits';
import { type NetworksLesson, type SilentHopsLesson, networksLesson, silentHopsLesson } from './route-shape';

/**
 * What the Walkthrough reads: a Trace snapshot, live or finished. The Phase is the client's, the
 * Target is `null` until the API has accepted it, and the Destination is TraceStore's: the DNS pick
 * or the IP-literal Target, `null` until known. `failure` is the code of a failed Trace (`null` for
 * one that failed with none), and `anycast` whether Enrichment found the Destination to be anycast.
 */
export type WalkthroughTrace = Pick<Trace, 'dns' | 'origin' | 'summary' | 'httpCheck'> & {
  phase: ClientPhase;
  target: Target | null;
  destination: DestinationView | null;
  hops: readonly Hop[];
  warnings: readonly Warning[];
  failure: FailureCode | null;
  anycast: boolean;
};

export type LessonId =
  | 'url'
  | 'dns'
  | 'path'
  | 'round-trips'
  | 'silent-hops'
  | 'networks'
  | 'http'
  | 'limits'
  | 'dns-failure'
  | 'ipv4';

/** One part of the Target's URL and what it is for. */
export interface UrlPart {
  label: string;
  value: string;
  note: string;
}

interface LessonBase {
  id: LessonId;
  /** The Lesson's name on the rail. */
  title: string;
  /** The Lesson's heading in the panel. */
  heading: string;
}

/** What every ready Lesson has, whatever it is about. */
export interface ReadyLessonBase extends LessonBase {
  status: 'ready';
  /** Who measured its numbers; `null` when it has none, or before the Origin is known. */
  measuredBy: string | null;
  whatHappened: string[];
  howItWorks: string[];
}

export interface UrlLesson extends ReadyLessonBase {
  id: 'url';
  /** The Target's URL, part by part. */
  parts: UrlPart[];
}

export interface PathLesson extends ReadyLessonBase {
  id: 'path';
  /** The Hop opening the Lesson focuses: the Destination Hop once it answered, else none. */
  focusHop: number | null;
}

/** One row of the DNS answer: the name, an alias, or an address with its TTL. */
export interface DnsRow {
  label: string;
  value: string;
  note: string;
  /** The A record picked as the Destination. */
  destination: boolean;
}

export interface DnsLesson extends ReadyLessonBase {
  id: 'dns';
  /** The hostname, each alias in chain order, then every address found. */
  records: DnsRow[];
}

export interface RoundTripsLesson extends ReadyLessonBase {
  id: 'round-trips';
  /** Who sent the packets: "the Probe", or "the Voyager server" when it traced the Route itself. */
  measurer: string;
  /** The sum for the Placed Hop farthest from the Origin; `null` without an Origin point or a Placed Hop. */
  sum: RoundTripSum | null;
  /** A Hop whose Implausible Location the sum proves impossible; `null` when there is none. */
  counterExample: RoundTripSum | null;
  /** The Hop opening the Lesson focuses: the sum's Hop, else none. */
  focusHop: number | null;
}

/** One part of the HTTP Check's time, placed on a bar that runs from 0 to 1. */
export interface WaterfallSegment {
  label: string;
  ms: number;
  start: number;
  width: number;
}

/** The HTTP Check's time, to scale: its segments and, where it can be trusted, one round trip. */
export interface Waterfall {
  segments: WaterfallSegment[];
  /** The sum of the segments: the whole bar. */
  totalMs: number;
  /** One round trip to the Destination, `at` its place on the bar; `null` where it could mislead. */
  roundTrip: { ms: number; at: number } | null;
}

export interface HttpLesson extends ReadyLessonBase {
  id: 'http';
  /** `null` for an HTTP Check that got no response. */
  waterfall: Waterfall | null;
}

/** A Lesson with its data, keyed on its id: each kind carries its own fields. */
export type ReadyLesson =
  | UrlLesson
  | DnsLesson
  | PathLesson
  | RoundTripsLesson
  | SilentHopsLesson
  | NetworksLesson
  | HttpLesson
  | LimitsLesson
  | DnsFailureLesson
  | Ipv4Lesson;

export interface WaitingLesson extends LessonBase {
  status: 'waiting';
  reason: string;
}

export type Lesson = ReadyLesson | WaitingLesson;

const SCHEME_NOTES: Record<Target['scheme'], string> = {
  https: 'How to connect: HTTP inside an encrypted TLS connection, on port 443.',
  http: 'How to connect: plain HTTP with no encryption, on port 80.',
};

const URL_HOW_IT_WORKS = [
  'A URL is used in three moments. First the hostname: packets on the internet are addressed by IP address, not by name, so the name is turned into an address before anything is sent. Then the scheme decides how to connect: https opens a TCP connection to port 443 and a TLS handshake that encrypts everything after it; http opens port 80 with no encryption. Only then is the HTTP request sent, and the path travels inside it.',
];

function urlLesson(target: Target, destination: DestinationView | null): UrlLesson {
  const ipLiteral = destination?.foundBy === 'ipLiteral';
  const url = new URL(target.url);
  const path = `${url.pathname}${url.search}`;
  const lookup = ipLiteral
    ? `${target.hostname} is already an IP address, so no DNS lookup was needed: the Probe traced it directly.`
    : `DNS looks up ${target.hostname} to find the IP address to send packets to.`;
  return {
    id: 'url',
    title: 'URL',
    heading: 'What the URL asks for',
    status: 'ready',
    measuredBy: null,
    whatHappened: [lookup, `The path, ${path}, is sent only once a connection is open, inside the HTTP request. DNS never sees it.`],
    howItWorks: URL_HOW_IT_WORKS,
    parts: [
      { label: 'Scheme', value: target.scheme, note: SCHEME_NOTES[target.scheme] },
      ipLiteral
        ? { label: 'IP address', value: target.hostname, note: 'Already an address: nothing to look up.' }
        : { label: 'Hostname', value: target.hostname, note: 'The name DNS turns into an IP address.' },
      { label: 'Path', value: path, note: 'Which page to ask for, carried by the HTTP request.' },
    ],
  };
}

const DNS_TITLE = 'DNS';
const DNS_HEADING = 'How the name became an address';

const DNS_HOW_IT_WORKS = [
  'DNS, the Domain Name System, turns names into IP addresses. A resolver asks on your behalf: it starts at the servers for the end of the name (such as .com) and is referred, one level at a time, to the servers responsible for the name itself. It keeps the answers it gets, so the next question for the same name is quicker.',
  'An A record holds an IPv4 address and an AAAA record an IPv6 one. A CNAME record says a name is an alias for another name, whose records are then looked up instead: sites often point their name at a CDN (a content delivery network) this way, which can answer with an address near whoever asked. A name can have several A records, to share the load between machines.',
  'Each answer carries a TTL (time to live) in seconds: how long a resolver may keep it before asking again. It is not the TTL of a packet, the Hop count that traceroute uses to find the Route.',
];

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function ttlNote(ttl: number | null): string {
  return ttl === null ? '' : `, TTL ${ttl} s`;
}

function dnsRows(hostname: string, dns: DnsResult): DnsRow[] {
  const rows: DnsRow[] = [{ label: 'Name', value: hostname, note: 'The hostname from the URL.', destination: false }];
  let alias = hostname;
  for (const record of dns.records) {
    if (record.type === 'CNAME') {
      rows.push({ label: 'CNAME', value: record.value, note: `${alias} is an alias for this name.`, destination: false });
      alias = record.value;
    } else if (record.type === 'A') {
      const destination = record.value === dns.destinationIp;
      const note = `IPv4 address${ttlNote(record.ttl)}.${destination ? ' The Destination: the address traced.' : ''}`;
      rows.push({ label: 'A', value: record.value, note, destination });
    } else {
      const note = `IPv6 address${ttlNote(record.ttl)}. Not traced: Voyager traces IPv4 only.`;
      rows.push({ label: 'AAAA', value: record.value, note, destination: false });
    }
  }
  return rows;
}

function aliasText(hostname: string, aliases: readonly string[]): string | null {
  const [first, ...rest] = aliases;
  if (first === undefined) return null;
  const chain = [`${hostname} is an alias (a CNAME record) for ${first}`, ...rest.map((name) => `which is an alias for ${name}`)];
  const last = aliases.at(-1) ?? first;
  return `${chain.join(', ')}, so DNS followed the ${aliases.length === 1 ? 'alias' : 'aliases'} to ${last} for the addresses.`;
}

function addressesText(dns: DnsResult): string {
  const a = dns.records.filter((record) => record.type === 'A').length;
  const aaaa = dns.records.filter((record) => record.type === 'AAAA').length;
  const found = [
    a === 1 ? '1 IPv4 address (an A record)' : `${a} IPv4 addresses (A records)`,
    ...(aaaa === 0 ? [] : [aaaa === 1 ? '1 IPv6 address (an AAAA record)' : `${aaaa} IPv6 addresses (AAAA records)`]),
  ].join(' and ');
  const picked =
    a === 1
      ? `: ${dns.destinationIp} became the Destination.`
      : `. Voyager traces one IPv4 address, the first it may trace: ${dns.destinationIp} became the Destination.`;
  return `It found ${found}${picked}`;
}

/** The lookup time, its number kept on one line with its unit. */
function lookupTime(durationMs: number): string {
  return durationMs < 0.5 ? 'under 1\u00a0ms' : `${Math.round(durationMs)}\u00a0ms`;
}

function dnsLesson(trace: WalkthroughTrace): Lesson | null {
  const { dns, target } = trace;
  if (target === null || trace.destination?.foundBy === 'ipLiteral') return null;
  if (dns === null) {
    return isRunning(trace.phase)
      ? { id: 'dns', title: DNS_TITLE, heading: DNS_HEADING, status: 'waiting', reason: 'waiting for the DNS lookup' }
      : null;
  }
  const aliases = dns.records.filter((record) => record.type === 'CNAME').map((record) => record.value);
  const ttl = dns.records.find((record) => record.type === 'A' && record.value === dns.destinationIp)?.ttl ?? null;
  const asker =
    trace.origin?.kind === 'server'
      ? 'The Voyager server both asked DNS and traced the Route.'
      : 'The Voyager server asked, not the Probe that traces the Route. DNS can answer differently depending on where the question comes from, so a Probe elsewhere could have been given a different address.';
  const whatHappened = [
    `The Voyager server asked DNS for ${target.hostname} and had the answer in ${lookupTime(dns.durationMs)}.`,
    aliasText(target.hostname, aliases),
    addressesText(dns),
    ttl === null
      ? null
      : `The answer for ${dns.destinationIp} came with a TTL of ${plural(ttl, 'second', 'seconds')}: resolvers may reuse it for that long before asking DNS again.`,
    asker,
  ].filter((paragraph) => paragraph !== null);
  return {
    id: 'dns',
    title: DNS_TITLE,
    heading: DNS_HEADING,
    status: 'ready',
    measuredBy: `Looked up by the Voyager server: ${dns.resolver}`,
    whatHappened,
    howItWorks: DNS_HOW_IT_WORKS,
    records: dnsRows(target.hostname, dns),
  };
}

function hopsText(count: number): string {
  return count === 1 ? '1 Hop' : `${count} Hops`;
}

/**
 * Who measured a Lesson's numbers on the Route: a Probe, or the Voyager server tracing itself. Until
 * the Origin is known, nobody is named: the claim waits for the measurement.
 */
function measuredByOrigin(origin: Origin | null): string | null {
  if (origin === null) return null;
  return origin.kind === 'server' ? `Measured by the Voyager server: ${origin.label}` : `Measured by the Probe: ${origin.label}`;
}

const PATH_HEADING = 'How traceroute finds the path';

const PATH_HOW_IT_WORKS = [
  'Every IP packet carries a time to live (TTL): a count that each Hop forwarding the packet lowers by one. When it reaches zero, that Hop drops the packet and usually sends back an ICMP "time exceeded" message from its own address.',
  'Traceroute uses this on purpose. It sends packets with a TTL of 1, then 2, then 3, and so on, so each round of answers comes from one Hop further along, with how long the round trip took. It stops when the Destination itself answers, or when it gives up. A Hop that never sends the message is listed as Silent: it still forwarded the packets, it just did not reply.',
];

function pathLesson(trace: WalkthroughTrace): Lesson | null {
  const { hops, phase } = trace;
  const last = hops.at(-1);
  if (last === undefined) {
    return isRunning(phase)
      ? { id: 'path', title: 'Path', heading: PATH_HEADING, status: 'waiting', reason: 'waiting for the Route' }
      : null;
  }
  const ip = trace.destination?.ip ?? null;
  const to = ip === null ? 'the Destination' : ip;
  const discovering = isDiscovering(phase);
  const destinationHop = ip === null ? undefined : hops.find((hop) => hop.kind === 'responding' && hop.ip === ip);
  const found = discovering
    ? `So far the Probe has found ${hopsText(hops.length)} on the way to ${to}.`
    : `The Probe found ${hopsText(hops.length)} on the way to ${to}.`;
  const ending =
    destinationHop !== undefined
      ? `The Destination answered at Hop ${destinationHop.index}.`
      : discovering
        ? null
        : `The Destination did not answer, so the Route ends at Hop ${last.index}, short of it.`;
  return {
    id: 'path',
    title: 'Path',
    heading: PATH_HEADING,
    status: 'ready',
    measuredBy: measuredByOrigin(trace.origin),
    whatHappened: [ending === null ? found : `${found} ${ending}`],
    howItWorks: PATH_HOW_IT_WORKS,
    focusHop: destinationHop?.index ?? null,
  };
}

const ROUND_TRIPS_HEADING = 'How far a round trip can go';

/** Light in fibre covers about 200 km per ms, the figure Enrichment's plausibility rule uses (architecture.md §3.4). */
const FIBRE_KM_PER_MS = 200;
/** The mean radius of the Earth, for great-circle distances. */
const EARTH_RADIUS_KM = 6371;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** The great-circle (haversine) distance between two points, in km. */
function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The shortest possible round trip to a point `km` away and back, at light's speed in fibre. */
function minimumRoundTripMs(km: number): number {
  return (2 * km) / FIBRE_KM_PER_MS;
}

/** "About" a distance: to the nearest 100 km, or 10 km under 1,000 km. */
function roundKm(km: number): number {
  const unit = km < 1000 ? 10 : 100;
  return Math.round(km / unit) * unit;
}

/** A computed round trip: whole ms, or a tenth of a ms under 10 ms. */
function roundMs(ms: number): number {
  return ms < 10 ? Math.round(ms * 10) / 10 : Math.round(ms);
}

const NUMBER = new Intl.NumberFormat('en-US');

/** "Sydney, Australia", "Australia", or `null` when neither is known. */
function placeName({ city, country }: GeoLocation): string | null {
  const code = CountryCode.safeParse(country);
  const parts = [city, code.success ? countryName(code.data) : country].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(', ');
}

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** One Hop's distance from the Origin, the shortest round trip light allows, and what the Probe measured. */
export interface RoundTripSum {
  hop: number;
  /** Where its location puts it, such as "Sydney, Australia". */
  place: string;
  /** About how far it is from the Origin, rounded. */
  distanceKm: number;
  /** The shortest possible round trip, there and back at 200 km per ms. */
  minimumMs: number;
  /** Its fastest measured round trip. */
  measuredMs: number;
}

/** A Hop's sum from `from`, with its unrounded distance; `null` when its location has no point or no name. */
function sumFor(hop: RespondingHop, from: GeoPoint): { sum: RoundTripSum; exactKm: number } | null {
  const place = placeName(hop.location);
  if (hop.location.point === null || place === null) return null;
  const exactKm = distanceKm(from, hop.location.point);
  const sum = {
    hop: hop.index,
    place,
    distanceKm: roundKm(exactKm),
    minimumMs: roundMs(minimumRoundTripMs(exactKm)),
    measuredMs: hop.rtt.minMs,
  };
  return { sum, exactKm };
}

/** The sum for the Placed Hop farthest from the Origin; `null` without an Origin point or a Placed Hop. */
function farthestSum(hops: readonly RespondingHop[], from: GeoPoint | null): RoundTripSum | null {
  if (from === null) return null;
  let farthest: { sum: RoundTripSum; exactKm: number } | null = null;
  for (const hop of hops) {
    const measured = hop.placement.placed ? sumFor(hop, from) : null;
    if (measured !== null && (farthest === null || measured.exactKm > farthest.exactKm)) farthest = measured;
  }
  return farthest?.sum ?? null;
}

/**
 * The first Hop whose location was rejected as an Implausible Location that the Origin's own point
 * shows to be impossible: farther away than its fastest round trip lets light go and come back.
 */
function counterExample(hops: readonly RespondingHop[], from: GeoPoint | null): RoundTripSum | null {
  if (from === null) return null;
  for (const hop of hops) {
    if (hop.placement.placed || hop.placement.reason !== 'implausible') continue;
    const measured = sumFor(hop, from);
    if (measured !== null && minimumRoundTripMs(measured.exactKm) > hop.rtt.minMs) return measured.sum;
  }
  return null;
}

function capitalised(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function hopRttText(hop: RespondingHop, role: string, measurer: string): string {
  const { minMs, avgMs, maxMs, samples } = hop.rtt;
  const times = samples === 1 ? 'once' : `${samples} times`;
  return `Hop ${hop.index}, ${role}, answered ${measurer} ${times}: ${minMs} ms at its fastest, ${avgMs} ms on average and ${maxMs} ms at its slowest.`;
}

const ROUND_TRIPS_HOW_IT_WORKS = [
  'A round-trip time (RTT) is how long a packet takes to reach a Hop and for its answer to come back. Traceroute sends a few packets to each Hop, so each has a fastest (min), an average (avg) and a slowest (max) round trip. The fastest is the closest to the real distance: anything slower spent extra time waiting in a queue or being answered by a busy Hop.',
  'Nothing travels faster than light, and in optical fibre light covers about 200 km per ms, two thirds of its speed in a vacuum. So a Hop d km away can never answer in less than 2 × d ÷ 200 ms: the packet has to get there and back. Real round trips take longer, because cables do not run in straight lines and every Hop on the way takes time to forward the packet.',
];

function roundTripsLesson(trace: WalkthroughTrace): Lesson | null {
  if (isRunning(trace.phase)) {
    return { id: 'round-trips', title: 'Round trips', heading: ROUND_TRIPS_HEADING, status: 'waiting', reason: 'waiting for locations' };
  }
  if (trace.phase !== 'ready') return null;
  const answered = trace.hops.filter((hop): hop is RespondingHop => hop.kind === 'responding');
  const last = answered.at(-1);
  if (last === undefined) return null;
  const ip = trace.destination?.ip ?? null;
  const destinationHop = answered.find((hop) => hop.ip === ip);
  const from = trace.origin?.location.point ?? null;
  const origin = trace.origin === null ? null : placeName(trace.origin.location);
  const sum = farthestSum(answered, from);
  const against = counterExample(answered, from);
  const measurer = trace.origin?.kind === 'server' ? 'the Voyager server' : 'the Probe';
  const whatHappened = [
    destinationHop === undefined
      ? hopRttText(last, 'the last to answer', measurer)
      : hopRttText(destinationHop, 'the Destination', measurer),
  ];
  if (sum !== null) {
    whatHappened.push(
      `Hop ${sum.hop} is in ${sum.place}, about ${NUMBER.format(sum.distanceKm)} km from the Origin${origin === null ? '' : ` in ${origin}`}. Light in fibre covers about 200 km per ms, so a round trip there and back takes at least ${sum.minimumMs} ms. ${capitalised(measurer)} measured ${sum.measuredMs} ms at its fastest.`,
    );
  }
  if (against !== null) {
    whatHappened.push(
      `A database placed Hop ${against.hop} in ${against.place}, about ${NUMBER.format(against.distanceKm)} km from the Origin. A round trip that far takes at least ${against.minimumMs} ms, but Hop ${against.hop} answered in ${against.measuredMs} ms at its fastest. That is physically impossible, so the location is wrong and Hop ${against.hop} is not drawn on the globe.`,
    );
  }
  return {
    id: 'round-trips',
    title: 'Round trips',
    heading: ROUND_TRIPS_HEADING,
    status: 'ready',
    measuredBy: measuredByOrigin(trace.origin),
    measurer,
    whatHappened,
    howItWorks: ROUND_TRIPS_HOW_IT_WORKS,
    sum,
    counterExample: against,
    focusHop: sum?.hop ?? null,
  };
}

/** One sum as the panel lays it out: its caption, and each round trip's share of the longer one, for bars to one scale. */
export interface RoundTripSumView extends RoundTripSum {
  title: string;
  /** The distance as the text gives it, such as "16,500". */
  distance: string;
  /** Faster than light allows: the counter-example. */
  impossible: boolean;
  /** Percent of the longer of the two round trips. */
  minimumShare: number;
  measuredShare: number;
}

/** The Round trips Lesson's sums, the example first, then any counter-example, ready to draw. */
export function roundTripsView(lesson: RoundTripsLesson): { measurer: string; sums: RoundTripSumView[] } {
  const view = (sum: RoundTripSum, title: string, impossible: boolean): RoundTripSumView => {
    const longest = Math.max(sum.minimumMs, sum.measuredMs);
    return {
      ...sum,
      title,
      distance: NUMBER.format(sum.distanceKm),
      impossible,
      minimumShare: longest === 0 ? 0 : (sum.minimumMs / longest) * 100,
      measuredShare: longest === 0 ? 0 : (sum.measuredMs / longest) * 100,
    };
  };
  const sums: RoundTripSumView[] = [];
  if (lesson.sum !== null) sums.push(view(lesson.sum, `Hop ${lesson.sum.hop} in ${lesson.sum.place}`, false));
  const against = lesson.counterExample;
  if (against !== null) sums.push(view(against, `Hop ${against.hop}, placed in ${against.place} by a database`, true));
  return { measurer: lesson.measurer, sums };
}

const HTTP_HEADING = 'What the HTTP Check measured';

/** The parts of the HTTP Check's time the bar draws, in the order the request goes through them. */
const SEGMENTS: [keyof HttpCheck['timings'], string][] = [
  ['tcpMs', 'TCP'],
  ['tlsMs', 'TLS'],
  ['firstByteMs', 'Waiting for first byte'],
  ['downloadMs', 'Download'],
];

const HTTP_HOW_IT_WORKS = [
  'Opening a page takes several exchanges before any of it arrives. TCP opens the connection: the Probe sends a SYN, the Destination answers with a SYN-ACK, and after that one round trip the connection is open. For https a TLS handshake follows, agreeing the keys that encrypt everything after it; it costs one or two more round trips, plus the time to do the cryptography. Then the HTTP request goes out, and waiting for the first byte is one more round trip plus the time the website takes to answer. Download is the rest of the response arriving.',
  'Status codes come in classes: the 200s mean success, the 300s a redirect to another address, the 400s a problem with what was asked for, and the 500s a failure at the website. Voyager makes one HTTP request and shows a redirect without following it. The Probe was given the Destination IP, so the HTTP Check did no DNS lookup of its own.',
];

const NO_RESPONSE_HOW_IT_WORKS = [
  'An HTTP Check fails before any response when the connection cannot be opened, because nothing answers on the port or a firewall drops the packets, or when the TLS handshake fails, for example over a certificate. It times out when the response does not arrive in time. Either way, the Route can still reach the Destination: traceroute and HTTP are separate measurements.',
];

const NO_RESPONSE_MEANING: Record<Exclude<HttpCheck['outcome'], 'ok'>, string> = {
  timeout:
    'The Probe sent the HTTP request, but no complete response came back in time, so there is no breakdown of the time to show.',
  failed:
    'The Probe could not open the connection, or could not finish the TLS handshake, so no HTTP request was answered and there is no breakdown of the time to show.',
};

function httpLesson(trace: WalkthroughTrace): Lesson | null {
  const check = trace.httpCheck;
  if (check === null) {
    return isRunning(trace.phase)
      ? { id: 'http', title: 'HTTP', heading: HTTP_HEADING, status: 'waiting', reason: 'waiting for the HTTP Check' }
      : null;
  }
  const lesson = { id: 'http', title: 'HTTP', heading: HTTP_HEADING, status: 'ready', measuredBy: measuredByOrigin(trace.origin) } as const;
  if (check.outcome !== 'ok') {
    return {
      ...lesson,
      whatHappened: [`${httpCheckText(check).outcome}.`, NO_RESPONSE_MEANING[check.outcome]],
      howItWorks: NO_RESPONSE_HOW_IT_WORKS,
      waterfall: null,
    };
  }
  const roundTripMs = roundTrip(trace);
  const { tcpMs, tlsMs } = check.timings;
  return {
    ...lesson,
    whatHappened: [
      statusText(check),
      protocolText(check.protocol),
      tcpMs === null ? null : tcpText(tcpMs, roundTripMs),
      tlsText(tlsMs, roundTripMs, trace.target?.scheme ?? null),
    ].filter((paragraph) => paragraph !== null),
    howItWorks: HTTP_HOW_IT_WORKS,
    waterfall: waterfall(check, roundTripMs),
  };
}

/**
 * One round trip to the Destination: its Hop's average RTT, to a tenth of a ms. `null` when it would
 * mislead: the Destination never answered, or the Probe may have reached another IP (#59).
 */
function roundTrip({ hops, destination, warnings }: WalkthroughTrace): number | null {
  if (warnings.some((warning) => warning.code === 'HOST_OVERRIDE_UNSUPPORTED')) return null;
  const hop = hops.find((each) => each.kind === 'responding' && each.ip === destination?.ip);
  return hop?.kind === 'responding' ? Math.round(hop.rtt.avgMs * 10) / 10 : null;
}

function waterfall(check: HttpCheck, roundTripMs: number | null): Waterfall | null {
  const measured = SEGMENTS.flatMap(([key, label]) => {
    const ms = check.timings[key];
    return ms === null ? [] : [{ label, ms }];
  });
  const totalMs = measured.reduce((sum, { ms }) => sum + ms, 0);
  if (totalMs === 0) return null;
  let startMs = 0;
  const segments = measured.map(({ label, ms }) => {
    const segment = { label, ms, start: startMs / totalMs, width: ms / totalMs };
    startMs += ms;
    return segment;
  });
  return {
    segments,
    totalMs,
    roundTrip: roundTripMs === null || roundTripMs > totalMs ? null : { ms: roundTripMs, at: roundTripMs / totalMs },
  };
}

/** How many round trips `ms` is, rounded, and at least one. */
function roundTrips(ms: number, roundTripMs: number): string {
  const count = Math.max(1, Math.round(ms / roundTripMs));
  return count === 1 ? 'about one round trip' : `about ${count} round trips`;
}

function tcpText(tcpMs: number, roundTripMs: number | null): string {
  if (roundTripMs === null) return `The TCP handshake took ${tcpMs} ms.`;
  const trips = roundTrips(tcpMs, roundTripMs);
  const measured = `the ${roundTripMs} ms the traceroute measured to the Destination`;
  return trips === 'about one round trip'
    ? `The TCP handshake took ${tcpMs} ms, ${trips}, matching ${measured}.`
    : `The TCP handshake took ${tcpMs} ms, ${trips} of ${measured}.`;
}

/** The TLS handshake as round trips, never a TLS version: Voyager does not keep it (#59). */
function tlsText(tlsMs: number | null, roundTripMs: number | null, scheme: Target['scheme'] | null): string | null {
  if (tlsMs === null) return scheme === 'http' ? 'There was no TLS handshake: http is not encrypted.' : null;
  return roundTripMs === null
    ? `The TLS handshake took ${tlsMs} ms.`
    : `The TLS handshake took ${tlsMs} ms, ${roundTrips(tlsMs, roundTripMs)}.`;
}

function statusText({ statusCode: code, redirectLocation }: HttpCheck): string | null {
  if (code === null) return null;
  const status = `The response was status ${code}`;
  if (code >= 200 && code < 300) return `${status}: success, the page was sent back.`;
  if (code >= 300 && code < 400) {
    return redirectLocation === null
      ? `${status}: a redirect, with no new address given.`
      : `${status}: a redirect to ${redirectLocation}. Voyager shows it but does not follow it, so these timings are for this first response only.`;
  }
  if (code >= 400 && code < 500) return `${status}: the website answered, but refused what was asked for or could not find it.`;
  if (code >= 500 && code < 600) return `${status}: the website answered with an error of its own.`;
  return `${status}.`;
}

const PROTOCOL_NOTES: Record<string, string> = {
  'HTTP/2': 'It came over HTTP/2, which carries many requests at once over one connection.',
  'HTTP/1.1': 'It came over HTTP/1.1, which carries one request at a time on a connection.',
};

function protocolText(protocol: string | null): string {
  if (protocol === null) return 'The Probe did not report which version of HTTP it used.';
  return PROTOCOL_NOTES[protocol] ?? `It came over ${protocol}.`;
}

/**
 * The Lessons of a Trace's Walkthrough, in cycle order; empty when it has none (#59). A failed Trace
 * has one only when its failure is about the Target or the Route, with a Lesson on why (#65).
 */
export function walkthrough(trace: WalkthroughTrace): Lesson[] {
  if (trace.target === null) return [];
  if (trace.phase === 'failed' && !failureTeaches(trace.failure)) return [];
  const measuredBy = measuredByOrigin(trace.origin);
  return [
    urlLesson(trace.target, trace.destination),
    trace.phase === 'failed' ? failureLesson(trace.target, trace.failure) : null,
    dnsLesson(trace),
    pathLesson(trace),
    roundTripsLesson(trace),
    silentHopsLesson(trace, measuredBy),
    networksLesson(trace, measuredBy),
    httpLesson(trace),
    limitsLesson(trace),
  ].filter((lesson) => lesson !== null);
}

/** The Hop a Lesson opens, the way a click on it would; `null` for a Lesson about no one Hop. */
export function lessonHop(lesson: ReadyLesson): number | null {
  return 'focusHop' in lesson ? lesson.focusHop : null;
}

/** What the Lesson helpers need of a Lesson: its id and whether it is ready. */
type Listed = { id: string; status: 'ready' } | { id: string; status: 'waiting' };
type Ready<L extends Listed> = Extract<L, { status: 'ready' }>;

function isReady<L extends Listed>(lesson: L): lesson is Ready<L> {
  return lesson.status === 'ready';
}

/** The first ready Lesson, where the Walkthrough opens; `null` while none is. */
export function firstReadyLesson<L extends Listed>(lessons: readonly L[]): Ready<L> | null {
  return lessons.find(isReady) ?? null;
}

/** The Lesson with `id`, if it is listed and ready; otherwise `null`. */
export function readyLesson<L extends Listed>(lessons: readonly L[], id: L['id']): Ready<L> | null {
  return lessons.filter(isReady).find((lesson) => lesson.id === id) ?? null;
}

/**
 * The ready Lesson after (`1`) or before (`-1`) the one with `id`, passing over any still waiting;
 * `null` at either end.
 */
export function adjacentReadyLesson<L extends Listed>(
  lessons: readonly L[],
  id: L['id'],
  direction: 1 | -1,
): Ready<L> | null {
  const ordered = direction === 1 ? lessons : [...lessons].reverse();
  return firstReadyLesson(ordered.slice(ordered.findIndex((lesson) => lesson.id === id) + 1));
}

/** What Next leads to from the Lesson with `id`: a ready Lesson, only Lessons still waiting, or the end. */
export type Following<L extends Listed> = { to: 'lesson'; lesson: Ready<L> } | { to: 'waiting' } | { to: 'end' };

export function whatFollows<L extends Listed>(lessons: readonly L[], id: L['id']): Following<L> {
  const lesson = adjacentReadyLesson(lessons, id, 1);
  if (lesson !== null) return { to: 'lesson', lesson };
  const index = lessons.findIndex((each) => each.id === id);
  return index < lessons.length - 1 ? { to: 'waiting' } : { to: 'end' };
}
