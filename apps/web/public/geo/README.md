# Map data for the globe

Natural Earth vectors, self-hosted (no raster texture, nothing from a CDN), each copied unchanged.

## Land

`ne_110m_land.geojson` is the land polygons the globe draws.

- **Data:** Natural Earth 1:110m Physical Vectors, Land (`ne_110m_land`), version 5.1.2.
- **Source:** <https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_land.geojson>, copied unchanged.
- **SHA-256:** `9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9`

## Countries

`ne_110m_admin_0_countries.geojson` is the country shapes (#45). The globe shades the country of each Hop located only to a country, and the API checks that country's nearest edge against the Hop's round-trip time (architecture.md §3.4). Both read this one copy: the API image ships it, so `render.yaml` lists it in the API's `buildFilter`.

- **Data:** Natural Earth 1:110m Cultural Vectors, Admin 0 – Countries (`ne_110m_admin_0_countries`), version 5.1.2, the same release as the land.
- **Source:** <https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_admin_0_countries.geojson>, copied unchanged.
- **SHA-256:** `6866c877d39cba9c357620878839b336d569f8c662d3cfab4cb1dbe2d39c977f`
- **Matched on `ISO_A2_EH`**, not `ISO_A2`: in 110m, `ISO_A2` is `-99` for France and Norway. Places with no ISO code (`-99`, such as N. Cyprus) are never matched. Small countries such as Singapore and Malta have no shape at this scale: they are not shaded, and the API skips the edge check for them.

## Licence

Public domain. "All versions of Natural Earth raster + vector map data … are in the public domain. You may use the maps in any manner" (<https://www.naturalearthdata.com/about/terms-of-use/>, and `LICENSE.md` in the source repository). No credit is required; we give it anyway: Made with Natural Earth.
