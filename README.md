# Kontwa

Point of sale for small shops in Haiti: a till app, a back-office for the owner, and the API behind both.
Kontwa is a **portfolio project built to product standards**: every rule that touches money or stock is enforced by the
database or by a test, not by hope.

> Status: the **API is complete** (414 tests). The **back-office** has its login, five colour palettes (each light and dark), the **sales dashboard**, the **tickets** (filters, receipts, CSV export, cancel, refund), the **items and categories** (photos, prices, costs, stock, alerts, versions by size or colour, items made of other items, extras and choices, spreadsheet import and export, price labels with barcodes), the **store cards** (tap to be known and pay with points, block, replace), the **employees** (roles and what each may do, till PIN, shops, hours worked, deactivation), **several shops** for one owner (shared items and cards, own stock, prices and tickets), the **stock** (journal of every movement, transfers between shops, shelf counts), the **suppliers** (orders by the case, partial deliveries, average cost), the **customers** (whole history, points, cards to give, the rule that earns one, spreadsheet import and export), the **reports** (by item, category, seller, customer, payment, day, hour or shop, with profit and CSV), the **cash drawers** (float, count, what is missing), **discounts** and the **settings** (store name and logo, payment methods, cash rounding, receipt message). The **till app** sells on a phone: PIN, scan, weighed items, basket, several discounts, a note, baskets put aside and taken back on any till, customer, cash with change, MonCash, store card, points, a bill split over several payments, receipt and drawer. It **goes on selling in cash without a connection**. A shop can be switched to a **restaurant**: rooms and tables, eat in, take away or delivery, a note on each dish, a kitchen screen per station, a bill before paying, and orders moved, split or merged.

## Why it is not a generic POS

| Local reality | What Kontwa does |
|---|---|
| Prices in gourdes, no coins below 5 HTG in daily use | Money is stored as **integer cents**; the cash part of a payment is **rounded to the coins in circulation** (configurable step and rule), and the difference is recorded on the ticket |
| Mobile money (MonCash) is a main payment method | **"Payment first, ticket second"**: the till creates a payment intent, the provider confirms it (an **HMAC-signed callback** for the simulator, a check asked by the API for MonCash), and only an accepted intent can pay a ticket, once |
| Many customers have no bank card | The shop issues its own **rechargeable NFC card**: the chip carries only a random code, the balance and its **append-only history** stay on the server, and the owner sets when a PIN is asked ([design and threat model](api/STORE_CARDS.md)) |
| Unstable connections, a till may resend a sale | Every sale carries a **client-generated id**: a resent sale returns the same ticket and never sells twice, even when two copies arrive at the same moment |
| Rice, sugar and charcoal sold by weight | Quantities to the gram (`numeric(12,3)`), each line rounded to the cent with integer arithmetic |
| A seller could pocket cash by deleting a sale | A sale is **never deleted**: only a manager can cancel it (who, when, why, enforced by a `CHECK` constraint) or refund it as a new linked ticket |

## Architecture

```
till app (React) ───Bearer token (PIN)──┐
Android app (Expo) ─Bearer token (PIN)──┤
                                        ├──> API (Express 5, TypeScript) ──> PostgreSQL
back-office (React) ──session cookie────┘        │
                                                 └── mobile money provider (simulator, or MonCash sandbox)
```

- `api/`: Express 5, `pg` (plain SQL, no ORM), zod validation, numbered SQL migrations run in one transaction each.
- `back-office/`: Vite, React 19, TypeScript, React Router, TanStack Query, Tailwind CSS 4. In development, Vite serves `/api` on the same origin as the page, so the session cookie stays first-party; colours are CSS variables switched by `data-palette` and `data-theme`.

- The **till** is a second page of the same package, at `/caisse/`: it shares the components, the colours and the API client, ships its own smaller bundle, and installs on a phone from the browser.
- The **customer's space** is a third page, at `/client/`, for an iPhone or a phone without the app: the shop's QR code opens it with a one-time code, and it shows the points, the purchases and a payment QR code that changes every thirty seconds. That code is signed in the browser (`@noble/hashes`), the same way as the Android app and the API, so it works without a network.
- `mobile/`: the **Android app**, in progress. Expo 58, React Native, Expo Router, TanStack Query, TypeScript strict, Jest and Testing Library. One app for both sides: the first launch asks *seller or customer*. A web page cannot reach NFC payment from a phone, a Bluetooth printer or the camera at full speed; a native app can. The device token is kept in the Android keystore (`expo-secure-store`), never the manager's account. A small Kotlin module, `modules/kontwa-hardware`, does what React Native has not: ESC/POS receipts over Bluetooth, reading store cards, and turning the customer's phone into a card (NFC host card emulation).

### Engineering choices worth a look
- **A till that survives a bad line**: one basket keeps one id until it is sold, so pressing "Valider" again after a lost answer returns the same ticket. Going back to the PIN keeps the basket; changing shop empties it.
- **Concurrency**: stock, refunds and mobile payments are checked **under row locks** (`SELECT ... FOR UPDATE`) inside the transaction that uses them; unique constraints act as the last line of defence.
- **Back-office sessions** live in an `httpOnly`, `Secure`, `SameSite=Strict` cookie (`__Host-` prefix) and in the database, stored as a SHA-256 hash: page scripts cannot read them, logging out ends them on the server, and changes sent with the cookie must come from an allowed `Origin` (CSRF). The till keeps a Bearer token.
- **A stock that explains itself**: one function changes a stock, and the same SQL statement writes the movement that says who, when and why. Movements are append-only (enforced by a trigger) and a test checks that they always add up to the stock. A shelf count applies the *gap*, not the counted value, so what the till sells during the count stays sold.
- **Bought by the case, sold by the unit**: an order counts cases, the stock counts units, and the conversion happens once, on delivery. Each delivery updates a weighted average cost computed over every shop *and* the goods travelling between two of them.
- **Several shops, one owner**: items, staff and customer cards belong to the *business*; stock, prices that differ, payment methods and tickets belong to the *shop*. The open shop is named on every request and checked against the person's shops in the database; a till stays in the shop where its PIN was typed.
- **Sizes and colours**: each version of an item is a product of its own, with its price, barcode and stock, under a *family* that holds what they share. Sales, purchases, counts and reports handle versions without a single special case; old receipts keep the name they were printed with.
- **A basket is its contents**: an item made of others has no stock of its own; selling it moves its components, locked together in one order so two sales cannot block each other. The recipe of the day is copied on the ticket line, so a refund puts back what really left.
- **Made to order, or made ahead**: a sandwich takes its ingredients when it is sold; a tray of pâtés takes them when it is baked, and then sells from its own stock. One switch on the item decides, and both ways cost the dish from what went into it.
- **What goods really cost**: transport and customs written at a delivery are shared between its lines by value, to the cent, and go into the average cost, without changing what the supplier is owed.
- **Taxes by line**: included in the price or added on top, per item and per shop. Each line is taxed on what was paid after the discount, and the figure is copied on the ticket, so a refund gives back its exact share and a new rate never rewrites an old receipt.
- **One receipt, three outputs**: the same function feeds the screen, the 80 mm printer and the text sent by WhatsApp, in French or in Creole.
- **A catalog import that tells the truth first**: the trial run does the real work in a transaction and takes it back, so what it announces is what will happen; every bad line is named, and one bad line means nothing is written.
- **A card that stays earned**: the owner chooses who gets a store card (free, sold, after *n* purchases or after an amount). Cancelled and refunded sales do not count, but once reached the date is written down, so a later refund or a harder rule never takes back what a customer was promised. A gift is possible, with a reason that stays in the card's history.
- **Roles re-read on every request**: the token only says *who* you are; role, status and shops come from the database, so a demotion or a deactivation applies at the next request.
- **A till is a device, not an address**: a manager installs it under a name and it receives a token, kept hashed by the API. Blocking a lost phone works at its next request, in the middle of a shift.
- **Selling without a connection**: a service worker keeps the till and a copy of the shelf; a cash sale made without a network is written on the device and sent later, in order, under the id it had from the start. The API honours the price the customer paid, the seller and the hour, gives the ticket the code already printed on the receipt, and refuses a sale whose total does not hold. A refused sale stays listed until someone settles it: it is never dropped in silence.
- **A manager's agreement is one action, not a mode**: a seller without the right to refund, cancel or give a special discount can still do it when a manager types their PIN on the same form. It travels with that one request, the name stays on the ticket, and nothing is left unlocked on the counter afterwards.
- **Guessing a PIN is bounded twice**: five wrong tries in a row lock the till, and twenty in an hour do too even with right ones in between, otherwise a seller could slip their own PIN in after every fourth guess at the manager's.
- **Hours nobody writes for themselves**: people clock in at the till under their own PIN, and only someone above them corrects a card. Every correction keeps the old hours, the reason and the name.
- **Points are money, so they are written like money**: every change goes through one function that moves the balance and writes the movement together. They pay like any other method, so a sale keeps its full price in the reports. A refund gives points back before cash, and takes back those the returned goods had earned, even if that leaves the customer below zero.
- **PIN codes** are stored as an HMAC (not bcrypt) so the database can enforce one PIN per person in the whole business; repeated failures lock that till for 5 minutes, and nobody else.
- **Store card payments** debit the card in the same transaction as the ticket, with one conditional `UPDATE`: two taps at once cannot spend the same money. The database keeps only a hash of the chip's code, and five wrong PINs block the card, even sent together.
- **Every screen is checked for accessibility**: on each push, a real browser opens the main screens on a computer and on a phone, in light and dark, and fails on any WCAG AA error axe can detect or any sideways scroll. The same run tops up a store card and pays with it, then sells at the till in cash and by phone, through the real API.
- **The kitchen only hears what changed**: each time an order is saved, the new lines are compared with the saved ones and the difference goes to the station that makes it, below zero for what is no longer wanted. A dish taken off an order already sent needs the right to cancel a sale, or a manager's PIN, or the money could go in a pocket.
- **Migrations are tested with data**: the migrations that rewrite existing rows (`0004`, `0006`, `0009`, `0021`, `0022`, `0025`, `0029`) each have a test that loads data in the old shape and checks the result.
- **A silence is not a refusal**: when MonCash does not answer, the request stays open and the API asks again with the same reference. A payment counts only when the reference *and* the amount match, and a till that repeats itself asks the customer once.
- **Refunds and costs keep history**: a ticket line copies the price and the cost of the day of the sale, so margins and refunds stay right when prices change.

## Run it locally

Requirements: Node.js 24 (`nvm use` reads `.nvmrc`), and PostgreSQL 15+ (or Docker).

```bash
docker compose up -d            # PostgreSQL with the kontwa and kontwa_test databases
cd api
cp .env.example .env
npm ci
npm run db:migrate
npm run db:seed                 # fictional shop, staff, products and 30 days of sales
npm run dev                     # http://localhost:3000
```

Then, in a second terminal:

```bash
cd back-office
npm ci
npm run dev                     # http://localhost:5173, the login screen fills in the demo account
                                # the till: http://localhost:5173/caisse/
                                # the customer's space: http://localhost:5173/client/
```

The Android app, with a phone on USB (developer mode on) and the Android SDK installed:

```bash
cd mobile
npm ci
adb reverse tcp:3000 tcp:3000   # the phone's localhost becomes the computer's API
npm run android                 # builds, installs and opens it on the phone
```

Push notifications need your own Firebase project: put its `google-services.json` in `mobile/`. Without it everything else works.

Demo accounts (fictional data): owner `patron@kontwa.app`, seller `demo@kontwa.app`, password `kontwa-demo`. At the till, the owner's PIN is `1111` and the seller's `2222`.

## Quality checks

```bash
cd api
npm test           # 414 tests, against the kontwa_test database
npm run typecheck
npm run lint       # Biome

cd ../back-office
npm test           # Vitest + Testing Library
npm run test:e2e   # Playwright in Chrome: needs ../api installed, and empties kontwa_test
npm run typecheck && npm run lint && npm run build

cd ../mobile
npm test && npm run typecheck && npm run lint
```

The same checks run on every push in GitHub Actions (the API against a PostgreSQL service).

## Known limits (marked `ponytail:` in the code)
- Mobile money refunds are refused: payouts are not implemented yet; refunds go back in cash.
- Each owner connects **their own MonCash merchant account** (Réglages, Mon compte MonCash): the money goes to the shop, never through Kontwa. The keys are checked with MonCash before being saved, and the secret is encrypted (AES-256-GCM, `ENCRYPTION_KEY`). The client follows the Merchant API documentation and is tested against a local stand-in server. Against the real sandbox, only the token and the status check were tried: **no real payment has been confirmed yet**. The live address is deduced from the other MonCash API, not checked: if it is wrong, an owner who picks real payments is told at verification that MonCash does not answer, and nothing is saved. Without an account, a shop has no MonCash button, except on the simulator, which runs outside production only (or with `MOBILE_SIMULATOR=on`, for a demo).
- MonCash never says "refused", documents no validity for a request and is not documented as calling back, so the till asks until the customer confirms; the 10 minutes after which it stops waiting (`expiresAt`) are Kontwa's own rule. A request the seller cancels can still be paid by the customer: it is then counted. Money confirmed after the seller gave up is offered at the next MonCash payment large enough, for one day; after that it is only in the database.
- Store cards use a chip that only stores a code, so someone holding the card could copy it; a signing chip (NTAG 424 DNA) is the upgrade. Real cards are read with Web NFC (Chrome on Android, HTTPS or localhost); everywhere else a simulated reader takes over.
- The screens no longer top up a card: keeping customers' money is regulated (in Haiti, by the central bank), so a card says who the customer is and they pay with points. The API still has top-ups, and a card that already holds money still pays with it.
- No e-mail provider yet: in development the "forgotten password" link is printed in the API's terminal, and in production the API says the service is unavailable rather than pretend.
- Behind a proxy, Express needs `trust proxy`, or every visitor shares one address in the password lock-out.
- The Creole words of the receipt have not been read by a second native speaker. Sending a receipt opens WhatsApp with the text ready: nothing leaves by itself.
- The spreadsheet of items does not carry their taxes.
- The kitchen screen asks the API every five seconds, and prints through the browser's own window: a slip does not come out of a kitchen printer by itself. An order taken without a connection is not sent to the kitchen.
- Without a connection the till only takes cash and cards of an outside terminal (store cards, mobile money, points and reserved discounts need the server), nobody can type their PIN to open it, and baskets put aside stay out of reach. Sales not sent yet live in the browser's storage: clearing it loses them.
- Importing a spreadsheet creates simple items: sizes and colours are added in the back-office. Printed barcodes are checked against the rules of Code 128, not yet with a real scanner.
- Paying with points needs the customer at the counter: their card or phone read, or a manager's PIN. The web till reads cards, not yet the customer's phone code: points by phone go through the Android till for now.
- Scanning with the camera uses the browser's Barcode Detection (Chrome on Android, HTTPS or localhost); elsewhere, a hand-held scanner or typing the code works. It has not been tried on a real phone yet.

## Credits
- Back-office interface based on the **Banking web App UI Kit** by [UIHUT](https://uihut.com), used under the UIHUT licence. The kit files are not part of this repository.
- All shop data, names and barcodes are fictional (barcodes use the in-store `2` prefix range).
