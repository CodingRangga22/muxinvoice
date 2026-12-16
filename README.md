# MuxInvoice

**One wallet, every invoice its own address.**

MuxInvoice is invoicing for freelancers and small shops on Stellar. Instead of
asking every customer to type a memo correctly, each invoice gets its own
[muxed account](https://developers.stellar.org/docs/learn/encyclopedia/transactions-specialized/muxed-accounts)
address (an `M...` address) derived from the merchant's single `G...` wallet.
The invoice number lives inside the address itself, so when the payment lands,
reconciliation is automatic: the payment tells you which invoice it pays.

Built for **Stellar Hacks: Full Orbit** (DoraHacks), December 2026.

- Live website: https://muxinvoice.regitaayuni143.workers.dev
- Demo video: 54-second walkthrough of the flow below, uploaded with the
  DoraHacks submission. Source page for the site is `site/index.html`.

## Why this exists

Memo-based reconciliation breaks in the real world. Customers forget the memo,
mistype it, or their wallet strips it, and the merchant is left matching
payments by amount and guesswork. Muxed accounts were designed for exactly
this: one base account, unlimited virtual sub-addresses, each carrying an id.
MuxInvoice turns that primitive into a product a small business can use:

1. Create an invoice, get a unique `M...` pay-to address.
2. Customer pays XLM to that address. No memo needed.
3. MuxInvoice reads Horizon, matches the payment by muxed id, and marks the
   invoice `unpaid`, `underpaid`, `paid`, or `overpaid`. Partial payments add up.
4. Split the money to the team in **one atomic transaction** with several
   payment operations, percentages exact to the stroop.

## How to run

Requirements: Node.js 18 or newer. No secrets, no mainnet funds. Everything
runs on Stellar testnet with friendbot-funded throwaway accounts.

```bash
npm install
npm run demo   # full end-to-end flow on testnet, prints tx hashes
npm test       # unit tests
```

The demo creates fresh testnet accounts in memory, funds them from friendbot,
creates a 25 XLM invoice, pays it from a customer account with **no memo**,
shows reconciliation flipping from `unpaid` to `paid`, then splits 60/40 to a
designer and a developer in a single transaction. It writes the public proof
(addresses and transaction hashes only, never secrets) to `demo-proof.json`.

Dashboard:

```bash
MERCHANT_PUBLIC_KEY=G...your-testnet-address... npm start
# open http://localhost:4173
```

Create invoices in the UI and watch their status update from Horizon every
15 seconds.

## Testnet proof

From a real demo run on 16 December 2026 (`demo-proof.json`):

- Merchant: `GDIYRDYBW772IF2LL2IJFPQCTQPRBCNF7WE6ZVLP2Z6CPQOF5WMWPUWZ`
- Invoice `1797454880102`, 25 XLM, pay-to muxed address
  `MDIYRDYBW772IF2LL2IJFPQCTQPRBCNF7WE6ZVLP2Z6CPQOF5WMWOAAAAGRIBKG5M37QC`
- Customer payment, no memo:
  [`a7f7a83603095b648c9d52712bc39849097e993104a2776dfb680d4ba5bd4b84`](https://stellar.expert/explorer/testnet/tx/a7f7a83603095b648c9d52712bc39849097e993104a2776dfb680d4ba5bd4b84)
- Atomic 60/40 team split:
  [`d6f40e94a801e90b0274681119f177ca872dc527c6f2ef5f77e20323b1517898`](https://stellar.expert/explorer/testnet/tx/d6f40e94a801e90b0274681119f177ca872dc527c6f2ef5f77e20323b1517898)

## Project layout

- `src/lib.js` - pure logic: muxed invoice addresses, stroop-exact splits,
  reconciliation. Fully unit-tested.
- `src/stellar.js` - Horizon testnet access: friendbot funding, payments,
  atomic splits, invoice checking.
- `src/server.js` + `public/index.html` - zero-dependency dashboard.
- `scripts/demo.js` - the one-command end-to-end demo.
- `test/lib.test.js` - unit tests (`node --test`).

## Honest status

Working today on testnet: invoice creation, muxed addresses, payment
reconciliation including partial and overpayment, atomic percentage splits,
dashboard. Not built yet: mainnet mode, USDC or other assets, SEP-7 payment
links and QR codes, persistent database (invoices are a local JSON file),
auth. The split is triggered manually; auto-split on payment is the obvious
next step.

## License

MIT
