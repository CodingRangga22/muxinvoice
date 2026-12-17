'use strict';
const StellarSdk = require('@stellar/stellar-sdk');

const STROOPS_PER_XLM = 10000000n;

/** Parse a decimal XLM string into stroops (BigInt), rejecting >7 decimals. */
function xlmToStroops(value) {
  const s = String(value).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) throw new Error(`invalid XLM amount: ${value}`);
  const [whole, frac = ''] = s.split('.');
  return BigInt(whole) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, '0'));
}

function stroopsToXlm(stroops) {
  const v = BigInt(stroops);
  const whole = v / STROOPS_PER_XLM;
  const frac = (v % STROOPS_PER_XLM).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * One merchant wallet, one muxed address per invoice.
 * The invoice number becomes the muxed id, so a payment to the M-address
 * reconciles itself: no memo for the customer to forget or mistype.
 */
function invoiceAddress(merchantPublicKey, invoiceId) {
  const id = BigInt(invoiceId);
  if (id < 0n || id > 18446744073709551615n) throw new Error('invoice id out of uint64 range');
  const base = new StellarSdk.Account(merchantPublicKey, '0');
  return new StellarSdk.MuxedAccount(base, id.toString()).accountId();
}

function decodeInvoiceAddress(muxedAddress) {
  const m = StellarSdk.MuxedAccount.fromAddress(muxedAddress, '0');
  return { merchant: m.baseAccount().accountId(), invoiceId: m.id() };
}

/**
 * Split stroops by integer percentages. Remainder goes to the first
 * recipient so the parts always sum exactly to the total.
 */
function splitStroops(totalStroops, shares) {
  const total = BigInt(totalStroops);
  const pctSum = shares.reduce((a, s) => a + s.percent, 0);
  if (pctSum !== 100) throw new Error(`shares must sum to 100, got ${pctSum}`);
  const parts = shares.map((s) => ({ ...s, stroops: (total * BigInt(s.percent)) / 100n }));
  const allocated = parts.reduce((a, p) => a + p.stroops, 0n);
  parts[0].stroops += total - allocated;
  return parts.map((p) => ({ ...p, amount: stroopsToXlm(p.stroops) }));
}

/**
 * Reconcile Horizon payment records against an invoice.
 * A payment counts when it lands on the merchant account carrying this
 * invoice's muxed id. Returns status: unpaid | underpaid | paid | overpaid.
 */
function reconcile(invoice, payments) {
  const expected = xlmToStroops(invoice.amount);
  let received = 0n;
  const matched = [];
  for (const p of payments) {
    if (p.type !== 'payment' || p.asset_type !== 'native') continue;
    const muxedId = p.to_muxed_id != null ? String(p.to_muxed_id) : null;
    const toMuxed = p.to_muxed || null;
    const matchesId = muxedId === String(invoice.id);
    const matchesAddress = toMuxed === invoice.address;
    if (!matchesId && !matchesAddress) continue;
    received += xlmToStroops(p.amount);
    matched.push({ hash: p.transaction_hash, amount: p.amount, from: p.from });
  }
  const status = received === 0n ? 'unpaid'
    : received < expected ? 'underpaid'
    : received === expected ? 'paid' : 'overpaid';
  return { status, received: stroopsToXlm(received), expected: invoice.amount, matched };
}

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

/**
 * SEP-7 payment URI for one invoice. The destination is the muxed M-address,
 * so no memo parameter is set: the invoice id already lives in the address.
 * Native XLM needs no asset_code. Testnet passphrase is explicit so a wallet
 * never mistakes this for a mainnet payment.
 */
function sep7PayUri(invoice) {
  if (!/^M[A-Z2-7]{68}$/.test(invoice.address || '')) throw new Error('destination must be a muxed M-address');
  xlmToStroops(invoice.amount); // validates amount, max 7 decimals
  const params = new URLSearchParams({
    destination: invoice.address,
    amount: String(invoice.amount),
    msg: `MuxInvoice #${invoice.id}`.slice(0, 300),
    network_passphrase: TESTNET_PASSPHRASE,
  });
  return `web+stellar:pay?${params.toString()}`;
}

/** Shareable invoice page link. Everything the pay page needs is in the query. */
function invoiceShareLink(baseUrl, invoice) {
  const params = new URLSearchParams({
    id: String(invoice.id),
    amount: String(invoice.amount),
    to: invoice.address,
  });
  if (invoice.who) params.set('who', invoice.who);
  if (invoice.desc) params.set('desc', invoice.desc);
  return `${baseUrl.replace(/\/$/, '')}/pay?${params.toString()}`;
}

module.exports = { xlmToStroops, stroopsToXlm, invoiceAddress, decodeInvoiceAddress, splitStroops, reconcile, sep7PayUri, invoiceShareLink, TESTNET_PASSPHRASE };
