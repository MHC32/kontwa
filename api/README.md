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

### Roles

The table of the "Équipe et rôles" screen, applied by the API (`src/admin/rights.ts`):

| Right | Founder | Billing | Support | Tech |
|---|:-:|:-:|:-:|:-:|
| See the businesses | ✓ | ✓ | ✓ | ✓ |
| Record a payment | ✓ | ✓ | | |
| Open the support view | ✓ | | ✓ | ✓ |
| Block a device | ✓ | | ✓ | ✓ |
| See the health | ✓ | | ✓ | ✓ |
| Manage the team, read the journal | ✓ | | | |
| Suspend, offer months, refund | 2 founders | | | |

Every sensitive action takes a reason (8 characters at least) and writes a line in `team_audit`, in the same
transaction, a table that refuses any change or deletion. Grave actions are requests: one founder asks, the other
approves or refuses, and nobody decides on their own request (also a CHECK in the database). Without the second
founder nothing happens: a request nobody decided on expires after 7 days, and the journal says so.

### Subscriptions

One price per shop: 1 000 HTG a month or 250 HTG a week (`src/subscription.ts`). The 7-day trial starts with the first
sale (a trigger on `tickets`). Payments are typed in by the team (MonCash, NatCash, transfer, cash, with a reference);
12 months paid give 13, and there is no other discount. Paid on time or within the 7 days of grace, the new period
follows the old due date (for a shop that never paid, the last day of its trial); once suspended, it starts on the
day of the payment.

After the grace, `requireWritable` turns the back-office read-only (`402 subscription_read_only`), in one place, right
after `requireAuth`. A till, a PIN typed on an installed device, is never stopped: sales, payments, drawers and kitchen
go on. The owner may still install or block a till and deactivate an employee.

### Support view

`POST /admin/businesses/:id/support` opens a visit of one hour with a reason. During it,
`GET /admin/support/:accessId/view/<path>` answers with the shop's own GET routes, for an allowed list of screens, with
the owner's view; anything else is refused, and keys that could hold a secret are removed from the answers. The owner
lists the visits with `GET /support-accesses`.

## MonCash, one account per business

There is no MonCash key in `.env`: each owner connects their own merchant account, and only the owner sees it
(`GET`, `PUT` and `DELETE /settings/moncash`, never in the support view).

- `PUT` asks MonCash for a token with the keys (no payment is made). Refused: `422 moncash_refused`; no answer:
  `502 moncash_unreachable`. In both cases nothing changes, and keys already there keep working.
- The secret is sealed with **AES-256-GCM** (`src/secrets.ts`) under `ENCRYPTION_KEY`, 64 hexadecimal characters, required
  in production: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep a copy: lost, every
  owner has to connect MonCash again. The secret never comes back through the API, sealed or not: only its last 3
  characters (`secretEnd`).
- Each payment request remembers the account it was made with, and is only checked with that one.
- A request answers `expiresAt` (10 minutes after it, Kontwa's rule: the Merchant API documents none) and, once paid,
  MonCash's `transactionId`. `POST /payment-intents/:id/cancel` gives up on a request still waiting; paid meanwhile, it
  answers `accepted`. Money confirmed after a cancel is still counted, and offered at the till (`/payment-intents/unused`).
- Without an account, `/payment-methods` leaves mobile money out and a request is refused (`409 moncash_not_connected`),
  unless the simulator runs: by default outside production only, or with `MOBILE_SIMULATOR=on`.
