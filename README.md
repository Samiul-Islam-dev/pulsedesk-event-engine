# PulseDesk

https://pulsedesk-event-engine.onrender.com/

Event ingestion service with idempotent writes, a MongoDB-backed worker with retries, a dead letter queue, an audit log and a small live dashboard.

**Demo mode: authentication is disabled.** There is no login, no register route and no access control. Anyone who can reach the server can send events, replay the DLQ and read the audit log. Do not put real data on a public deployment.

## Stack

Node.js 18+, Express, Mongoose (MongoDB), Socket.io, plain HTML/CSS/JS in `public/`.

## Setup

```
npm install
cp .env.example .env
npm run dev
```

On Windows cmd use `copy .env.example .env`. Set `MONGODB_URI` in `.env`, then open http://localhost:5000.

## Environment variables

| Name | Required | Description |
|------|----------|-------------|
| MONGODB_URI | yes | MongoDB connection string |
| PORT | no | HTTP port, default 5000 |
| WORKER_POLL_MS | no | Worker poll interval, default 2000 |
| WORKER_MAX_ATTEMPTS | no | Attempts before an event is dead-lettered, default 5 |
| WORKER_BASE_DELAY_MS | no | First retry delay, doubled on each retry, default 2000 |

`src/server.js` sets public DNS servers (8.8.8.8, 1.1.1.1) so `mongodb+srv` lookups work on networks whose DNS blocks SRV records.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | /health | 200 when MongoDB is connected, 503 otherwise |
| POST | /api/events | Ingest an event. Requires `Idempotency-Key` header |
| GET | /api/events | List events. Filters: `type`, `source`, `status`, `from`, `to`, `page`, `limit` |
| GET | /api/dlq | List dead letter entries. `status` is `dead` (default), `replayed` or `all` |
| POST | /api/dlq/:id/replay | Put a dead event back in the queue. Returns 202 |
| GET | /api/audit-logs | List audit entries. Filters: `action`, `event`, `page`, `limit` |

### POST /api/events

Body: `type` (required), `source`, `payload` (JSON object), `occurredAt` (ISO date).

| Result | Status |
|--------|--------|
| New key | 201 |
| Same key, same body | 200 with `Idempotent-Replayed: true`, original event returned |
| Same key, different body | 422 |
| Missing or invalid key, invalid body, bad JSON | 400 |
| Body over 10kb | 413 |

Errors are always `{ "message": "..." }`.

### Event lifecycle

`pending` -> `processing` -> `processed`. A failed attempt moves the event to `retrying` with a delay that doubles each time (2s, 4s, 8s, 16s). After the last attempt it becomes `dead` and a record is written to the `dead_letter_events` collection. A DLQ replay resets attempts and queues the event again.

### Audit log

Entries are insert-only. Update and delete operations on the model are rejected. Actions: `ingest` (new event), `replay` (duplicate key request), `dlq_replay` (DLQ replay).

## Testing the DLQ

Payload flag `simulateFailure` makes the built-in handler fail:

- `true` fails until the event is replayed from the DLQ once.
- `"always"` fails every time.

Using the dashboard:

1. Set "Simulate failure" to "Fail until replayed from the DLQ" and send the event.
2. Watch the status go `processing`, `retrying`, then `dead` after about 30 seconds. The entry appears in the dead letter queue.
3. Press Replay. The event is processed and the entry leaves the queue.

Using curl (cmd syntax):

```
curl -X POST http://localhost:5000/api/events -H "Content-Type: application/json" -H "Idempotency-Key: dlq-test-1" -d "{\"type\":\"order.created\",\"payload\":{\"simulateFailure\":true}}"
curl http://localhost:5000/api/dlq
curl -X POST http://localhost:5000/api/dlq/<id>/replay
```

Set `WORKER_BASE_DELAY_MS=200` to shorten the wait while testing.

## Deploy on Render

1. Push the repository to GitHub. `.env` is git-ignored.
2. In MongoDB Atlas, open Network Access and allow `0.0.0.0/0`, since Render uses changing IP addresses.
3. In Render choose New, Web Service and connect the repository.
4. Runtime Node, build command `npm install`, start command `npm start`.
5. Add the environment variable `MONGODB_URI`. Do not set `PORT`, Render provides it.
6. Set the health check path to `/health`.
7. Deploy and open the service URL. WebSockets work without extra configuration.

Free instances sleep when idle. The worker runs inside the web process, so queued events are processed once the instance wakes up.
