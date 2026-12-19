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
| Staff | Replaces a customer's card to spend it | Not prevented, but signed: name, time and reason stay in the card's history |
| Staff | Loosens the PIN limits | Owner only |
| Anyone with the database | Pays with stolen rows | Codes are stored as SHA-256, PINs as an HMAC whose key is not in the database |
| Bad network | Sends a top-up or a sale twice | A client-generated id makes the second one a replay |

## Known limits

- **A copied chip.** A plain tag (NTAG213) gives its code to any reader held against it. The PIN limits the loss. The fix is a chip that signs each tap with a counter (NTAG 424 DNA), checked by the server.
- **The PIN is typed on the shop's screen**, so a dishonest seller can watch it. A bank terminal has a separate certified keypad.
- **Top-ups are not in the sales report yet**, so the owner compares them with the till card by card.
- Before holding real customers' money, the shop must check with the central bank (BRH) whether an authorization is needed.
