import type { DelegationPath, DelegationReply, DnsResult, Origin } from '@voyager/contracts';
import { zoneText } from '../panels/route-text';
import { isRunning } from '../trace/client-phase';
import type { ReadyLessonBase, WaitingLesson, WalkthroughTrace } from './lesson';
import { lookedUpBy, routeMeasurer } from './measurer';
import { counted } from './wording';

/** The DNS Lesson (#61): how the Target's name became the Destination's address. */

/** One row of the DNS answer: the name, an alias, or an address with its TTL. */
export interface DnsRow {
  label: string;
  value: string;
  note: string;
  /** The A record picked as the Destination. */
  destination: boolean;
}

/** One name server the Probe asked, on the Delegation Path's ladder. */
export interface DelegationRow {
  /** The zone it answers for, as read aloud: "root", ".com", "example.com". */
  zone: string;
  server: string;
  /** How long it took to answer, its number kept on one line with its unit. */
  time: string;
  /** What it said: a Referral to the next zone, or the Answer. */
  note: string;
}

/** The Delegation Path as the DNS Lesson shows it (#92): its own measurer, apart from the lookup's. */
export interface DelegationLadder {
  measuredBy: string;
  replies: DelegationRow[];
}

export interface DnsLesson extends ReadyLessonBase {
  id: 'dns';
  /** The hostname, each alias in chain order, then every address found. */
  records: DnsRow[];
  /** `null` when the Trace has no Delegation Path: the Lesson then reads as it would without one. */
  delegation: DelegationLadder | null;
}

const DNS_TITLE = 'DNS';
const DNS_HEADING = 'How the name became an address';

const DNS_HOW_IT_WORKS = [
  'DNS, the Domain Name System, turns names into IP addresses. A resolver asks on your behalf: it starts at the servers for the end of the name (such as .com) and is referred, one level at a time, to the servers responsible for the name itself. It keeps the answers it gets, so the next question for the same name is quicker.',
  'An A record holds an IPv4 address and an AAAA record an IPv6 one. A CNAME record says a name is an alias for another name, whose records are then looked up instead: sites often point their name at a CDN (a content delivery network) this way, which can answer with an address near whoever asked. A name can have several A records, to share the load between machines.',
  'Each answer carries a TTL (time to live) in seconds: how long a resolver may keep it before asking again. It is not the TTL of a packet, the Hop count that traceroute uses to find the Route.',
];

function ttlNote(ttl: number | null): string {
  return ttl === null ? '' : `, TTL ${ttl} s`;
}

function dnsRows(hostname: string, dns: DnsResult): DnsRow[] {
  const rows: DnsRow[] = [
    {
      label: 'Name',
      value: hostname,
      note: 'The hostname from the URL.',
      destination: false,
    },
  ];
  let alias = hostname;
  for (const record of dns.records) {
    if (record.type === 'CNAME') {
      rows.push({
        label: 'CNAME',
        value: record.value,
        note: `${alias} is an alias for this name.`,
        destination: false,
      });
      alias = record.value;
    } else if (record.type === 'A') {
      const destination = record.value === dns.destinationIp;
      const note = `IPv4 address${ttlNote(record.ttl)}.`;
      rows.push({ label: 'A', value: record.value, note, destination });
    } else {
      const note = `IPv6 address${ttlNote(record.ttl)}. Not traced: Voyager traces IPv4 only.`;
      rows.push({
        label: 'AAAA',
        value: record.value,
        note,
        destination: false,
      });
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

/** Every name server's reply in the order the measurer asked, from the root down to the Answer. */
function inOrder(path: DelegationPath): DelegationReply[] {
  return [...path.referrals, path.answer];
}

/**
 * An anycast name server has a copy in many places, and the measurer reached the nearest: so it has no
 * one place to draw, and its row says so (#94).
 */
function anycastNote(reply: DelegationReply, note: string): string {
  return !reply.placement.placed && reply.placement.reason === 'anycast' ? `${note} Answered by the nearest copy.` : note;
}

function delegationLadder(path: DelegationPath, origin: Origin | null): DelegationLadder {
  const measurer = routeMeasurer(origin);
  const asker = measurer.name;
  const zones = inOrder(path).map((reply) => zoneText(reply.zone));
  const row = (reply: DelegationReply, note: string): DelegationRow => ({
    zone: zoneText(reply.zone),
    server: reply.server,
    time: lookupTime(reply.timeMs),
    note: anycastNote(reply, note),
  });
  return {
    measuredBy: measurer.line ?? `Measured by ${asker}`,
    replies: [
      ...path.referrals.map((reply, index) => row(reply, `Referred ${asker} to the servers for ${zones[index + 1]}.`)),
      row(
        path.answer,
        path.answer.alias === null ? 'The Answer.' : `An alias for ${path.answer.alias}; its own servers aren't shown.`,
      ),
    ],
  };
}

/** The Delegation Path told as one sentence: who the measurer asked, in turn, and what the last one said. */
function delegationText(path: DelegationPath, origin: Origin | null): string {
  const asker = routeMeasurer(origin).name;
  const asked = inOrder(path).map((reply) => {
    const zone = zoneText(reply.zone);
    return zone === 'root' ? 'a root server' : `the servers for ${zone}`;
  });
  const answer = path.answer.alias === null ? 'which gave the Answer' : `which answered with an alias for ${path.answer.alias}`;
  const sentence = `${asker} also asked the name servers itself, one level at a time: ${asked.join(', then ')}, ${answer}.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export function dnsLesson(trace: WalkthroughTrace): DnsLesson | WaitingLesson | null {
  const { dns, target } = trace;
  if (target === null || trace.destination?.foundBy === 'ipLiteral') return null;
  if (dns === null) {
    return isRunning(trace.phase)
      ? {
          id: 'dns',
          title: DNS_TITLE,
          heading: DNS_HEADING,
          status: 'waiting',
          reason: 'waiting for the DNS lookup',
        }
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
      : `The answer for ${dns.destinationIp} came with a TTL of ${counted(ttl, 'second', 'seconds')}: resolvers may reuse it for that long before asking DNS again.`,
    asker,
    trace.delegationPath === null ? null : delegationText(trace.delegationPath, trace.origin),
  ].filter((paragraph) => paragraph !== null);
  return {
    id: 'dns',
    title: DNS_TITLE,
    heading: DNS_HEADING,
    status: 'ready',
    byline: lookedUpBy(dns.resolver),
    whatHappened,
    howItWorks: DNS_HOW_IT_WORKS,
    records: dnsRows(target.hostname, dns),
    delegation: trace.delegationPath === null ? null : delegationLadder(trace.delegationPath, trace.origin),
  };
}
