# MuxInvoice

**One wallet, every invoice its own address.**

MuxInvoice is invoicing for freelancers and small shops on Stellar. Instead of
asking every customer to type a memo correctly, each invoice gets its own
[muxed account](https://developers.stellar.org/docs/learn/encyclopedia/transactions-specialized/muxed-accounts)
address (an `M...` address) derived from the merchant's single `G...` wallet.
The invoice number lives inside the address itself, so when the payment lands,
reconciliation is automatic: the payment tells you which invoice it pays.

Built for **Stellar Hacks: Full Orbit** (DoraHacks), December 2026.

- Live website: https://muxinvoice.ranswebthree.workers.dev
- Invoice assistant, full screen: https://muxinvoice.ranswebthree.workers.dev/assistant
- Shareable payment page with SEP-7 QR: https://muxinvoice.ranswebthree.workers.dev/pay?id=1797454880102&amount=25&asset=XLM&who=Customer&desc=Logo%20design&to=MDIYRDYBW772IF2LL2IJFPQCTQPRBCNF7WE6ZVLP2Z6CPQOF5WMWOAAAAGRIBKG5M37QC
- Demo video: https://youtu.be/UgpamS0O3Hs (voiced walkthrough of the flow
  below, including the invoice assistant). Source pages for the site are
  `site/index.html` and `site/assistant.html`.

## Why this exists

Memo-based reconciliation breaks in the real world. Customers forget the memo,
mistype it, or their wallet strips it, and the merchant is left matching
payments by amount and guesswork. Muxed accounts were designed for exactly
this: one base account, unlimited virtual sub-addresses, each carrying an id.
MuxInvoice turns that primitive into a product a small business can use:

1. Create an invoice, get a unique `M...` pay-to address.
2. Customer pays XLM or Circle testnet USDC to that address. No memo needed.
3. MuxInvoice reads Horizon, matches the payment by muxed id and exact asset, and marks the
   invoice `unpaid`, `underpaid`, `paid`, or `overpaid`. Partial payments add up.
4. Once paid, the team split is **prepared automatically** as one atomic
   unsigned transaction with several payment operations, percentages exact
   to the stroop. The merchant reviews it and signs in their own wallet.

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

Create XLM or USDC testnet invoices in the UI and watch their status and
live payment history timeline update from Horizon every 15 seconds. Each
invoice card lists matched payments oldest first with running total, status
after each payment, remaining amount, and transaction hash. The same history
is available as JSON at `GET /api/invoices/:id/history` and in the assistant
("history invoice 1797454880102") and on the shareable pay page. USDC invoices name the Circle testnet issuer
`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` everywhere it matters: the dashboard, the
assistant draft, the shareable pay page, and the SEP-7 QR (`asset_code` plus
`asset_issuer`). Reconciliation is asset-exact, so XLM never counts toward a
USDC invoice and USDC from another issuer never counts either. Both wallets
need a trustline to Circle testnet USDC before a USDC payment can settle.

## Testnet proof

From a real demo run on 16 December 2026 (`demo-proof.json`):

- Merchant: `GDIYRDYBW772IF2LL2IJFPQCTQPRBCNF7WE6ZVLP2Z6CPQOF5WMWPUWZ`
- Invoice `1797454880102`, 25 XLM, pay-to muxed address
  `MDIYRDYBW772IF2LL2IJFPQCTQPRBCNF7WE6ZVLP2Z6CPQOF5WMWOAAAAGRIBKG5M37QC`
- Customer payment, no memo:
  [`a7f7a83603095b648c9d52712bc39849097e993104a2776dfb680d4ba5bd4b84`](https://stellar.expert/explorer/testnet/tx/a7f7a83603095b648c9d52712bc39849097e993104a2776dfb680d4ba5bd4b84)
- Atomic 60/40 team split:
  [`d6f40e94a801e90b0274681119f177ca872dc527c6f2ef5f77e20323b1517898`](https://stellar.expert/explorer/testnet/tx/d6f40e94a801e90b0274681119f177ca872dc527c6f2ef5f77e20323b1517898)

## Invoice assistant (AI agent)

The live website includes a working invoice assistant on its own full screen
page. It does the paperwork, not the signing:

- Drafts an invoice from plain language, for example "bill Sara 40 USDC for a
  landing page, split 60/40", and derives the real muxed pay-to address in
  the browser (same encoding as `src/lib.js`, verified against the proof
  address above).
- Checks payment status and live payment history live from Horizon testnet and explains reconciliation
  in plain words: which muxed id matched, how much arrived, what is still due.
- Prepares the team split automatically once Horizon shows the invoice
  paid: exact amounts from the received total, an unsigned XDR preview, and
  a SEP-7 `web+stellar:tx` wallet link with a five minute signing window.
  Checking the proof invoice in the assistant shows this live.
- Stops for human confirmation before creating anything. It never holds keys,
  never signs, and never broadcasts. The human reviews and signs in their own
  wallet.

Honest scope: the demo assistant uses deterministic local parsing plus live
Horizon reads, so it works with no API key and exposes no secret. A hosted
LLM version would sit behind the same confirmation gate; the safety rule does
not change with the model. Try it at
https://muxinvoice.ranswebthree.workers.dev/assistant

## Project layout

- `src/lib.js` - pure logic: muxed invoice addresses, stroop-exact splits,
  reconciliation. Fully unit-tested.
- `src/stellar.js` - Horizon testnet access: friendbot funding, payments,
  atomic splits, invoice checking.
- `src/server.js` + `public/index.html` - zero-dependency dashboard.
- `scripts/demo.js` - the one-command end-to-end demo.
- `test/lib.test.js` - unit tests (`node --test`).

## Honest status

Working today on testnet: XLM and Circle testnet USDC invoice creation, muxed
addresses, shareable payment links with SEP-7 QR codes (the assistant issues
a /pay link per invoice, the customer scans and pays with amount, asset, and
address prefilled, no memo), asset-exact payment reconciliation including
partial and overpayment, live payment history timelines per invoice
(`paymentHistory` in `src/lib.js`, `invoiceHistory` in `src/stellar.js`,
`GET /api/invoices/:id/history` on the dashboard, timeline in the assistant
and on the pay page, refreshed from Horizon every 15 seconds), atomic
percentage splits, auto-split preparation
after payment (`autoSplitProposal` in `src/lib.js` and `prepareAutoSplit` in
`src/stellar.js`: ready only when paid or overpaid, splits the received
amount, returns an unsigned XDR plus SEP-7 tx URI; the dashboard exposes it
at `POST /api/invoices/:id/split-proposal`), the dashboard, and the invoice
assistant demo on the website (natural language drafting, Horizon status
checks, split preparation, human confirmation, no keys, no signing). The
split is never signed or broadcast by MuxInvoice: the merchant reviews every
operation and signs in their own wallet, and a stale preview expires instead
of settling late. Not built yet: mainnet mode, assets beyond XLM and Circle
testnet USDC, persistent database (invoices are a local JSON file), auth,
and a hosted LLM behind the assistant. No token exists and none is planned.

## License

MIT
