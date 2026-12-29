# Circle (working name)

A small social app for close friends: up to 30 friends each, who praise, recommend, ask, and share memories.

## Try it on GitHub (Codespaces)

On the repository page choose **Code > Codespaces > Create codespace on main**. The first start takes a few minutes, then the app starts itself and the terminal shows its address and the demo password. If it does not open, use the **Ports** tab, port 3000.

This is for testing, not hosting: the codespace stops when idle. The port is private to you; making it public in the **Ports** tab lets anyone with the address reach it.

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

## Deploy

The `Dockerfile` builds one container that serves the web app and the API, and applies database migrations when it starts. It runs anywhere that has Postgres. It needs `DATABASE_URL`, `APP_URL`, `SMTP_URL` and `MAIL_FROM`.

`render.yaml` sets it up on [Render](https://render.com) with paid plans (about $13 a month plus database storage, when this was written):

1. Get SMTP details from an email provider and verify your sending domain there.
2. In Render, choose **New > Blueprint** and connect this repository.
3. Enter `SMTP_URL` (for example `smtps://user:password@smtp.example.com:465`, with special characters URL-encoded) and `MAIL_FROM`.
4. Apply. Later pushes to `main` deploy once CI passes.

For a custom domain, also set `APP_URL` to it.

## Password accounts

The owner can create an account that signs in with a username and password, which helps where no email is sent:

```bash
pnpm create-account --email someone@example.com --username Someone
```

It prints a random password once. Running it again for the same email resets the password. There is no public sign-up with passwords.

## Demo account

Set `DEMO_PASSWORD` (at least 12 characters) and restart. The login page then offers a demo sign-in with username `demo` and that password. It shows made-up friends and posts, which are recreated on every restart. The demo account cannot create or accept invites, so it never connects with real people. Unset the variable and restart to remove it.

## Rules

- Friendship is mutual, created by a single-use invite that expires after 7 days.
- At most 30 friends per person, enforced by a database trigger.
- Interactions go from one friend to another.
- You see an interaction if its two people are still friends, and each is you or your friend (`apps/api/src/feed.ts`).
- Either side of an interaction can delete it.
- Blocking ends the friendship and stops either person accepting the other's invites. The blocked person is not told. Old exchanges stay hidden unless the two become friends again.
- Deleting an account removes its interactions, friendships, invites and blocks. Copies in database backups last until the host expires them.

## API

All routes except `/health` and `/auth/email*` need `Authorization: Bearer <token>`.

Paths are under `/api`.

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
| GET | `/blocks` | |
| POST | `/blocks` | `{ userId }` |
| DELETE | `/blocks/:id` | |
| DELETE | `/me` | |

## Adding an action type

Add an entry to `INTERACTION_TYPES` in `packages/shared/src/interactions.ts`. Set `replyTo` if it is a reply. Then describe its form in `apps/web/src/types.ts` (the type check fails until you do).

## Before launch

- Reporting abusive content
- Rate limiting
- Data export
- Database backup and restore check, and error monitoring
