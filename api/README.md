# Kontwa API

Express 5 and PostgreSQL. Setup, tests and the shops' side are described in the [repository README](../README.md).

## The team console (`/admin`)

The routes under `/admin` serve the console of the Kontwa team, not the shops. They share nothing with the shops' accounts:

- another table (`team_members`), other sessions (`team_sessions`) and another cookie (`__Host-kontwa_team`);
- their own origins, `ADMIN_ORIGINS` (default `http://localhost:5174`): every change is refused from any other site;
- **double authentication for everyone**: the password opens a session that can only set up or type the 6-digit code
  (TOTP, RFC 6238, any authenticator app). The code secret is never stored: it is derived from a seed in the database
  and `PIN_SECRET`. A code works once, and five wrong codes lock the account for five minutes.

### Creating the first founder

A founder is never created through the API, so that nobody holding one founder's account can give themselves the
second seat. On the server, with `DATABASE_URL` pointing at the right database:

```sh
npm run team:founder -- --email hantz@kontwa.ht --name "Hantz"
```

The command prints an invitation token, valid three days and shown once. From the console's site, set the password
with it:

```sh
curl -X POST "$API/admin/auth/invitation" -H "Origin: $CONSOLE" -H 'Content-Type: application/json' \
  -d '{"token": "…", "password": "at least eight characters"}'
```

Then sign in (`POST /admin/auth/login`, then `POST /admin/auth/two-factor/setup` and `/enable` the first time,
`POST /admin/auth/code` afterwards). The same command creates the second founder; a third is refused by the database.

A founder who lost their phone or password: `npm run team:founder -- --email … --reset` ends their sessions and prints
a new invitation. The other founder cannot do it from the console, or their agreement on grave actions would mean nothing.
