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

Open http://localhost:5173. To try it with two people, sign in with a second email address in a private window, opened from an invite link. In development no email is sent: the sign-in link is printed in the `pnpm dev` output.

Tests use a separate database:

```bash
docker compose exec db createdb -U circle circle_test
pnpm test
```

## Layout

- `apps/api`: Fastify API, SQL migrations, tests
- `apps/web`: React web app (Vite). In development it forwards `/api` to the API
- `packages/shared`: interaction types and their validation, shared with future clients

## Sign-in

People get a single-use link by email that expires in 15 minutes. To send real email, set `SMTP_URL`, `MAIL_FROM` and `APP_URL` (see `.env.example`). Each address can have 3 unused links at a time, and each visitor is limited to 10 requests a minute on each sign-in route. Behind a reverse proxy, set `TRUST_PROXY=true`.

## Rules

- Friendship is mutual, created by a single-use invite that expires after 7 days.
- At most 30 friends per person, enforced by a database trigger.
- Interactions go from one friend to another.
- You see an interaction if its two people are still friends, and each is you or your friend (`apps/api/src/feed.ts`).
- Either side of an interaction can delete it.

## API

All routes except `/health` and `/auth/email*` need `Authorization: Bearer <token>`.

| Method | Path | Body or query |
| --- | --- | --- |
| POST | `/auth/email` | `{ email, invite? }` |
| POST | `/auth/email/check` | `{ token }` |
| POST | `/auth/email/verify` | `{ token, displayName? }` (name required for new people) |
| POST | `/auth/sign-out` | |
| GET | `/me`, `/friends`, `/health` | |
| POST | `/invites` | |
| GET | `/invites/:token` | |
| POST | `/invites/:token/accept` | |
| DELETE | `/friends/:id` | |
| POST | `/interactions` | `{ type, recipientId, payload, parentId? }` |
| DELETE | `/interactions/:id` | |
| GET | `/feed` | `?limit=&cursor=` |

## Adding an action type

Add an entry to `INTERACTION_TYPES` in `packages/shared/src/interactions.ts`. Set `replyTo` if it is a reply. Then describe its form in `apps/web/src/types.ts` (the type check fails until you do).

## Before launch

- Blocking and reporting
- Rate limiting
- Account deletion and data export
- Hosting and deployment
