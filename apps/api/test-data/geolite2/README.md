# GeoLite2 test databases

`GeoLite2-City-Test.mmdb` and `GeoLite2-ASN-Test.mmdb` are MaxMind's public test databases, copied unchanged from [maxmind/MaxMind-DB](https://github.com/maxmind/MaxMind-DB) `test-data/` at commit `b01eaf5e62593e193c0028e6ee01601f1d092b05`. That repository is licensed under the MIT License (copied here as `LICENSE-MIT`) or the Apache License 2.0, at your option. They are not real GeoLite2 data: the networks and locations are made up for testing readers, and their source is `source-data/GeoLite2-{City,ASN}-Test.json` in that repository.

They are used by the API's unit and integration tests, `npm run e2e`, local development (`.env.example`), and the CI Docker build (`--build-arg GEOLITE2_SOURCE=test`). Never in production: the real image downloads GeoLite2 with the `GeoIP.conf` build secret ([docs/deployment.md](../../../../docs/deployment.md)).

Addresses the tests rely on:

| Address | City database | ASN database |
|---|---|---|
| `81.2.69.142` | London, GB, accuracy 10 km | — |
| `89.160.20.128` | Linköping, SE, accuracy 76 km | AS29518 Bredband2 AB |
| `67.43.156.1` | BT, no city (country only) | AS35908, no organisation |
| `216.160.83.57` | Milton, US, accuracy 22 km | AS209, no organisation |
| `1.1.1.1` | — | — |
