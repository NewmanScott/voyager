# Airport codes for hostname placement

`airports.json` maps an IATA airport code to `[lat, lng, city, country]`. Placement reads it to turn the city code in a carrier's Hop hostname into a point (architecture.md §3.4, #44). It is read when the module loads: there is no network call at runtime or in tests.

- **Data:** OurAirports `airports.csv`, downloaded 2026-12-14 (SHA-256 `accb930f25d580781f53ab931265ffbe532966599849dbf74aab7a80cdd89476`).
- **Source:** <https://davidmegginson.github.io/ourairports-data/airports.csv> (<https://ourairports.com/data/>).
- **Subset:** large and medium airports with a 3-letter IATA code, a municipality and a country; coordinates rounded to 0.01° (about 1 km, well inside the 50 km radius a code is placed with). Where two airports share a code, the large one wins.
- **Licence:** public domain. "All data is released to the Public Domain, and comes with no guarantee of accuracy or fitness for use" (<https://ourairports.com/data/>). No credit is required; the page footer gives it anyway.

The metro codes carriers use that are not airports (CHI, NYC, WDC, TOR, LON, PAR, TYO) are kept by hand in `../hostname.ts`, and win over an airport with the same code.

## Regenerating

Download `airports.csv` by hand to a folder outside the repository, then from the repository root:

```sh
npx tsx apps/api/scripts/build-airports.ts <path/to/airports.csv>
```

Update the date and SHA-256 above, and check that the hostname tests still pass.
