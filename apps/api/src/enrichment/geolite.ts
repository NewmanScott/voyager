import { open, type Reader, type Response } from 'maxmind';
import { z } from 'zod';
import type { GeoLocation, NetworkInfo } from '@voyager/contracts';

/** What GeoLite2 knows about one address: its network and its approximate location. */
export interface GeoRecord {
  network: NetworkInfo;
  location: GeoLocation;
}

/** GeoLite2 City and ASN, open in memory. `locate` never throws: of an unknown address it knows nothing. */
export interface GeoDatabase {
  locate(ip: string): GeoRecord;
}

/** Where the two GeoLite2 databases are (`GEOLITE2_CITY_PATH`, `GEOLITE2_ASN_PATH`). */
export interface GeoLitePaths {
  cityPath: string;
  asnPath: string;
}

/** A GeoLite2 database could not be opened, e.g. the file is missing. */
export class GeoLiteUnavailable extends Error {
  override readonly name = 'GeoLiteUnavailable';
}

const NOTHING: GeoRecord = {
  network: { asn: null, organisation: null },
  location: { city: null, country: null, point: null, accuracyRadiusKm: null },
};

/** Knows nothing about any address: development without the databases. */
export const noGeoLite: GeoDatabase = { locate: () => NOTHING };

/** The parts of a GeoLite2 City record Voyager reads. The file is data from outside: parsed, not trusted. */
const CityRecord = z.object({
  city: z.object({ names: z.object({ en: z.string().optional() }) }).optional(),
  country: z.object({ iso_code: z.string().optional() }).optional(),
  location: z
    .object({ latitude: z.number(), longitude: z.number(), accuracy_radius: z.number().optional() })
    .optional(),
});

const AsnRecord = z.object({
  autonomous_system_number: z.number().int().optional(),
  autonomous_system_organization: z.string().optional(),
});

/**
 * A City record as a GeoLocation. Only a city-level answer keeps its point: for a country-level one
 * GeoLite2 gives the country's centre, which is not where the address is.
 */
function toLocation(record: unknown): GeoLocation {
  const parsed = CityRecord.safeParse(record);
  if (!parsed.success) return NOTHING.location;
  const { city, country, location } = parsed.data;
  const cityName = city?.names.en ?? null;
  const cityLevel = cityName !== null && location !== undefined;
  return {
    city: cityName,
    country: country?.iso_code ?? null,
    point: cityLevel ? { lat: location.latitude, lng: location.longitude } : null,
    accuracyRadiusKm: cityLevel ? (location.accuracy_radius ?? null) : null,
  };
}

function toNetwork(record: unknown): NetworkInfo {
  const parsed = AsnRecord.safeParse(record);
  if (!parsed.success) return NOTHING.network;
  return {
    asn: parsed.data.autonomous_system_number ?? null,
    organisation: parsed.data.autonomous_system_organization ?? null,
  };
}

async function openDatabase(path: string): Promise<Reader<Response>> {
  try {
    return await open<Response>(path);
  } catch (error) {
    throw new GeoLiteUnavailable(`Could not open the GeoLite2 database at ${path}.`, { cause: error });
  }
}

/** The record for `ip`, or `null` when the reader has none or `ip` is not an address. */
function find(reader: Reader<Response>, ip: string): unknown {
  try {
    return reader.get(ip);
  } catch {
    // The reader throws only for a string that is not an IP address: that address is unknown.
    return null;
  }
}

/** Opens GeoLite2 City and ASN into memory. Throws `GeoLiteUnavailable` if either can't be read. */
export async function openGeoLite({ cityPath, asnPath }: GeoLitePaths): Promise<GeoDatabase> {
  const [city, asn] = await Promise.all([openDatabase(cityPath), openDatabase(asnPath)]);
  return {
    locate: (ip) => ({ network: toNetwork(find(asn, ip)), location: toLocation(find(city, ip)) }),
  };
}
