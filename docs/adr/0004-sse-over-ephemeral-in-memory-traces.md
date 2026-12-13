# Traces are delivered over SSE from in-memory, expiring state

A Trace takes 10–60 s, which is too long for one waiting request on Render's free tier. `POST /traces` returns `202` with a random UUID. The frontend then opens `GET /traces/:id/events`, a Server-Sent Events stream that pushes changes of Phase, each Hop and any warnings, and `GET /traces/:id` returns a snapshot for catching up. Traces live in a map inside the API process and are deleted 10 minutes after they finish. There is no database, which matches the brief's no-persistence rule and Render's single instance with no disk.

## Consequences

A restart or redeploy loses any Trace that is running. That is acceptable: the Viewer simply submits again. Rate limiting is also held in memory, which is only correct while the service runs as a single instance.
