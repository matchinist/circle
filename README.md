# Circle (working name)

A small social app for close friends: up to 30 friends each, who praise, recommend, ask, and share memories.

## Run locally

Needs Node 22, pnpm and Docker.

```bash
pnpm install
cp .env.example .env
docker compose up -d --wait
pnpm migrate
pnpm dev
```

Open http://localhost:5173. To try it with two people, sign in as a second username in a private window and open an invite link there.

Tests use a separate database:

```bash
docker compose exec db createdb -U circle circle_test
pnpm test
```

## Layout

- `apps/api`: Fastify API, SQL migrations, tests
- `apps/web`: React web app (Vite). In development it forwards `/api` to the API
- `packages/shared`: interaction types and their validation, shared with future clients

## Rules

- Friendship is mutual, created by a single-use invite that expires after 7 days.
- At most 30 friends per person, enforced by a database trigger.
- Interactions go from one friend to another.
- You see an interaction if its two people are still friends, and each is you or your friend (`apps/api/src/feed.ts`).
- Either side of an interaction can delete it.

## API

All routes except `/health` and `/auth/dev-login` need `Authorization: Bearer <token>`.

| Method | Path | Body or query |
| --- | --- | --- |
| POST | `/auth/dev-login` | `{ handle, displayName? }` (only with `DEV_AUTH=true`) |
| GET | `/me`, `/friends`, `/health` | |
| POST | `/invites` | |
| POST | `/invites/:token/accept` | |
| DELETE | `/friends/:id` | |
| POST | `/interactions` | `{ type, recipientId, payload, parentId? }` |
| DELETE | `/interactions/:id` | |
| GET | `/feed` | `?limit=&cursor=` |

## Adding an action type

Add an entry to `INTERACTION_TYPES` in `packages/shared/src/interactions.ts`. Set `replyTo` if it is a reply. Then describe its form in `apps/web/src/types.ts` (the type check fails until you do).

## Before launch

- Real sign-in (dev login is a placeholder, and there is no other way to sign in yet)
- Blocking and reporting
- Rate limiting
- Account deletion and data export
- Hosting and deployment
