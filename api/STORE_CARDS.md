# Store cards: design and threat model

A shop issues its own rechargeable NFC card. The customer pays the shop first, then taps to spend.

## Principles

1. **The chip is a name, not a wallet.** It carries a random 128-bit code. The balance lives on the server, so rewriting a chip changes nothing.
2. **The history is the truth.** Every change of a balance is a row in `store_card_movements`, written in the same transaction as the balance. Their sum is the balance (the tests check it after each scenario). A trigger refuses `UPDATE` and `DELETE`: a mistake is fixed by a second movement that points to the first.
3. **The card is charged with the sale or not at all.** Ticket, payment and debit share one transaction.
4. **Check under the lock.** Status, code, PIN rule and balance are read again under the card's row lock: what was true at the tap may not be true at the charge.

## Who could cheat, and what stops them

| Who | Attempt | Answer |
|---|---|---|
| Thief | Uses a stolen card for big purchases | PIN from an amount the owner sets |
| Thief | Splits a big purchase into small ones | PIN once payments without it add up to a total, counted since the last correct PIN (the rule banks use for contactless cards) |
| Thief | Guesses the PIN | Five tries, counted before they are checked so parallel tries cannot share one; then the card is blocked. Obvious PINs are refused |
| Thief | Guesses a card's code | 2^128 possibilities: a rate limit would add nothing |
| Customer | Taps twice at once to spend the same money | Row lock and a conditional `UPDATE`, `CHECK (balance_cents >= 0)` behind them |
| Customer | Keeps the old chip after a replacement | The code changes; the old one is unknown at once, even for a sale already started |
| Staff | Turns a card's balance into cash with a refund | What the card paid goes back to the card first, whatever method is asked |
| Staff | Refunds onto a card more than it paid | Capped at what that card paid for that sale, minus earlier refunds |
| Staff | Tops up without taking the cash | The employee's name is on every top-up; cancelling one needs a reason and happens once |
| Staff | Picks a customer by name and spends their points | Points leave only with the customer's card or phone read at the till, or the PIN of someone who may manage customers, whose name stays on the ticket |
| Staff | Replaces a customer's card to spend it | Not prevented, but signed: name, time and reason stay in the card's history |
| Staff | Loosens the PIN limits | Owner only |
| Anyone with the database | Pays with stolen rows | Codes are stored as SHA-256, PINs as an HMAC whose key is not in the database |
| Bad network | Sends a top-up or a sale twice | A client-generated id makes the second one a replay |

## The customer's phone instead of the card

The Android app can stand for the card, by NFC or with a QR code. The shop links it once, at the till or in the back-office, and gives a code of eight letters, valid fifteen minutes and once. The customer's card is read first, or someone with the right to manage customers answers with their PIN: the owner does not need to be there.

The phone holds a secret and shows a code that changes every thirty seconds: `KW1.<phone>.<use my points>.<signature>`. It needs no network to pay. The till sends the code to the server, which answers with a token that stands for the card during one sale.

| Who | Attempt | Answer |
|---|---|---|
| Thief | Photographs the QR code | It lives thirty seconds, ninety with the clocks' margin, and works once |
| Thief | Changes "use my points" in the code | The signature covers it |
| Thief | Guesses a link code | 31^8 possibilities, fifteen minutes, ten tries per address |
| Thief | Uses a stolen phone | Android must be unlocked for NFC; the card's PIN rules apply as with the card; the shop cuts the phone off, or links the new one |
| Thief | Reads the phone in a pocket | It answers only while the Pay screen is open |
| Staff | Links their own phone to a customer | Needs the customer's card at the counter, or a PIN of someone who may manage customers; signed, and the phone cut off is told at once |
| Staff | Keeps a token to charge again | One sale, in this shop, for five minutes |
| Another shop | Reads a customer who is not theirs | The phone is refused until that shop links it |
| Anyone with the database | Signs codes | The secret is derived from a key that is not in the database |

## Known limits

- **A till without NFC.** A computer has no reader: the till shows the cards made in that browser, to be clicked. There, "her card was read" only means someone clicked it. On a real till, a phone with NFC, the card must be there.
- **A relayed phone.** Two accomplices can carry the code from a phone held open on the Pay screen to a till far away. The thirty seconds and the PIN limit the loss.

- **A copied chip.** A plain tag (NTAG213) gives its code to any reader held against it. The PIN limits the loss. The fix is a chip that signs each tap with a counter (NTAG 424 DNA), checked by the server.
- **The PIN is typed on the shop's screen**, so a dishonest seller can watch it. A bank terminal has a separate certified keypad.
- **Top-ups are not in the sales report yet**, so the owner compares them with the till card by card.
- Before holding real customers' money, the shop must check with the central bank (BRH) whether an authorization is needed.
