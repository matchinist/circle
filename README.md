# Circle (working name)

A small social app for close friends: up to 30 friends each, who ask, suggest and praise, and answer each other.

## Try it on GitHub (Codespaces)

On the repository page choose **Code > Codespaces > Create codespace on main**. The first start takes a few minutes, then the app starts itself and the terminal shows its address and the demo password. If it does not open, use the **Ports** tab, port 3000.

To let a friend in, run this in the codespace terminal. It starts the app, makes the port public, checks the link and creates their password login:

```bash
bash .devcontainer/share.sh friend@example.com Friend
```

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

## Live site: GitHub Pages and Supabase

Every push to `main` publishes `apps/web` to GitHub Pages, built to use Supabase instead of the API server.

1. In Supabase, open **SQL Editor**, paste `supabase/schema.sql` and run it. Run it again after it changes.
2. Under **Authentication > Sign In / Providers > Email**, turn off **Confirm email** to let people in without an email. Leave it on only with your own SMTP server set up.
3. Under **Authentication > URL Configuration**, set **Site URL** to the address of the site.

On the live site people sign up with email and password. The email-link, username and demo sign-ins belong to the API server only. The rules live twice, in `apps/api` and in `supabase/schema.sql`, so change both.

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

## What people can do

The plus button starts a post: pick a kind, mention friends, write it.

| Kind | Mentioned friends can |
| --- | --- |
| A or B | vote |
| Ask anything | answer in text |
| Ranking (2 to 6 items) | order the items; results are combined |
| Movie, music, place (optional IMDb, Spotify or Google Maps link) | rate 1 to 5 stars |
| +1 a skill | see it counted on their profile (one per person per skill) |

Mentioned friends and the author can also comment. In-app alerts cover mentions, first responses and comments, and are checked every 10 seconds while the page is open. There are no email or push alerts.

## Rules

- Friendship is mutual, created by a single-use invite that expires after 7 days. At most 30 friends per person, enforced in the database.
- You see a post if you wrote it, are mentioned in it, or are friends with the author and everyone mentioned (`apps/api/src/visibility.ts`).
- You only read votes, answers and comments from the author and your own friends.
- The author can delete a post. A mentioned friend can remove their own mention.
- Blocking ends the friendship and stops either person accepting the other's invites. The blocked person is not told.
- Deleting an account removes its posts, replies, friendships, invites and blocks. Copies in database backups last until the host expires them.

## API

Paths are under `/api`. All but `/health` and `/auth/*` sign-in routes need `Authorization: Bearer <token>`.

| Method | Path | Body or query |
| --- | --- | --- |
| POST | `/auth/email`, `/auth/email/check`, `/auth/email/verify` | email sign-in links |
| POST | `/auth/password`, `/auth/demo` | `{ username, password }` |
| GET | `/me`, `/friends`, `/blocks`, `/notifications` | |
| POST | `/invites`, `/invites/:token/accept`, `/blocks`, `/notifications/read` | |
| GET | `/feed` | `?limit=&cursor=` |
| POST | `/posts` | `{ type, mentionIds, payload }` |
| GET, DELETE | `/posts/:id` | |
| PUT | `/posts/:id/response` | `{ payload }` |
| POST | `/posts/:id/comments` | `{ body }` |

## Adding a kind of post

Add an entry to `POST_TYPES` in `packages/shared/src/posts.ts`, then its hint in `apps/web/src/Create.tsx` and how it looks in `PostCard.tsx`. No database migration is needed.

## Before launch

- Reporting abusive content
- Rate limiting
- Data export
- Database backup and restore check, and error monitoring
