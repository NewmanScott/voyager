# Enrichment uses a local GeoLite2 database, refreshed by a scheduled redeploy

Free hosted geolocation APIs fall short: IPinfo Lite has no city data, ip-api.com's free tier is non-commercial and HTTP-only, and ipapi.co's free tier isn't for production. MaxMind GeoLite2 City + ASN, loaded as a local `.mmdb` file, gives city and ASN with no lookup leaving our server, and also gives the Viewer's country from the Viewer's IP, used only to choose the Probe (#86). Render has no disk, so the database is downloaded at Docker build time using a license key kept as a secret. A weekly GitHub Action triggers a redeploy, which meets the GeoLite2 licence's rule that outdated copies be deleted within 30 days of a new release.

## Considered Options

DB-IP Lite needs no key, but it updates monthly and has lower coverage. It remains the fallback if the MaxMind terms become a problem.
