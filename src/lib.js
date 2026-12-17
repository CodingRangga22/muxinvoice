'use strict';
const StellarSdk = require('@stellar/stellar-sdk');

const STROOPS_PER_XLM = 10000000n;
const USDC_TESTNET_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const ASSETS = {
  XLM: { code: 'XLM', issuer: null, label: 'XLM (native)' },
  USDC: { code: 'USDC', issuer: USDC_TESTNET_ISSUER, label: 'USDC (Circle testnet)' },
};

/** Normalize an invoice asset. Only native XLM and Circle testnet USDC are supported. */
function normalizeAsset(asset) {
  if (asset == null || asset === '') return { ...ASSETS.XLM };
  const code = String(typeof asset === 'object' ? asset.code : asset).trim().toUpperCase();
  if (code === 'NATIVE') return { ...ASSETS.XLM };
  if (!ASSETS[code]) throw new Error(`unsupported asset: ${code}`);
  const issuer = typeof asset === 'object' ? (asset.issuer || asset.assetIssuer || null) : null;
  if (code === 'USDC' && issuer && issuer !== USDC_TESTNET_ISSUER) {
    throw new Error('USDC issuer must be the Circle testnet issuer');
  }
  return { ...ASSETS[code] };
}

function invoiceAsset(invoice) {
  return normalizeAsset(invoice.assetIssuer ? { code: invoice.asset, issuer: invoice.assetIssuer } : invoice.asset);
}

function paymentMatchesAsset(payment, asset) {
  if (asset.code === 'XLM') return payment.asset_type === 'native';
  return payment.asset_type === 'credit_alphanum4'
    && payment.asset_code === 'USDC'
    && payment.asset_issuer === USDC_TESTNET_ISSUER;
}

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
  const asset = invoiceAsset(invoice);
  const expected = xlmToStroops(invoice.amount);
  let received = 0n;
  const matched = [];
  for (const p of payments) {
    if (p.type !== 'payment' || !paymentMatchesAsset(p, asset)) continue;
    const muxedId = p.to_muxed_id != null ? String(p.to_muxed_id) : null;
    const toMuxed = p.to_muxed || null;
    const matchesId = muxedId === String(invoice.id);
    const matchesAddress = toMuxed === invoice.address;
    if (!matchesId && !matchesAddress) continue;
    received += xlmToStroops(p.amount);
    matched.push({ hash: p.transaction_hash, amount: stroopsToXlm(xlmToStroops(p.amount)), from: p.from, asset: asset.code, assetIssuer: asset.issuer, createdAt: p.created_at || null, pagingToken: p.paging_token || null });
  }
  const status = received === 0n ? 'unpaid'
    : received < expected ? 'underpaid'
    : received === expected ? 'paid' : 'overpaid';
  return { status, received: stroopsToXlm(received), expected: invoice.amount, asset: asset.code, assetIssuer: asset.issuer, matched };
}


/**
 * Live payment history for one invoice: every Horizon payment that matched
 * this muxed id and exact asset, oldest first, with a running total and the
 * status after each payment. This is the timeline a merchant watches while
 * partial payments land. Read-only: no keys, no signing.
 */
function paymentHistory(invoice, payments) {
  const reconciliation = reconcile(invoice, payments || []);
  const expected = xlmToStroops(invoice.amount);
  const events = reconciliation.matched.slice().sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    if (ta !== tb) return ta - tb;
    return String(a.pagingToken || '').localeCompare(String(b.pagingToken || ''), undefined, { numeric: true });
  });
  let running = 0n;
  const timeline = events.map((event) => {
    running += xlmToStroops(event.amount);
    const statusAfter = running < expected ? 'underpaid'
      : running === expected ? 'paid' : 'overpaid';
    return { ...event, runningTotal: stroopsToXlm(running), statusAfter };
  });
  return {
    invoiceId: String(invoice.id),
    status: reconciliation.status,
    received: reconciliation.received,
    expected: reconciliation.expected,
    remaining: stroopsToXlm(expected > running ? expected - running : 0n),
    asset: reconciliation.asset,
    assetIssuer: reconciliation.assetIssuer,
    paymentCount: timeline.length,
    timeline,
    network: 'testnet',
  };
}

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

/**
 * SEP-7 payment URI for one invoice. The destination is the muxed M-address,
 * so no memo parameter is set: the invoice id already lives in the address.
 * Native XLM needs no asset_code. USDC carries asset_code and the Circle
 * testnet asset_issuer. Testnet passphrase is explicit so a wallet never
 * mistakes this for a mainnet payment.
 */
function sep7PayUri(invoice) {
  if (!/^M[A-Z2-7]{68}$/.test(invoice.address || '')) throw new Error('destination must be a muxed M-address');
  xlmToStroops(invoice.amount); // validates amount, max 7 decimals
  const asset = invoiceAsset(invoice);
  const params = new URLSearchParams({
    destination: invoice.address,
    amount: String(invoice.amount),
    msg: `MuxInvoice #${invoice.id}`.slice(0, 300),
    network_passphrase: TESTNET_PASSPHRASE,
  });
  if (asset.code === 'USDC') {
    params.set('asset_code', 'USDC');
    params.set('asset_issuer', USDC_TESTNET_ISSUER);
  }
  return `web+stellar:pay?${params.toString()}`;
}

/** Shareable invoice page link. Everything the pay page needs is in the query. */
function invoiceShareLink(baseUrl, invoice) {
  const params = new URLSearchParams({
    id: String(invoice.id),
    amount: String(invoice.amount),
    to: invoice.address,
  });
  const asset = invoiceAsset(invoice);
  params.set('asset', asset.code);
  if (asset.issuer) params.set('asset_issuer', asset.issuer);
  if (invoice.who) params.set('who', invoice.who);
  if (invoice.desc) params.set('desc', invoice.desc);
  return `${baseUrl.replace(/\/$/, '')}/pay?${params.toString()}`;
}

/** SEP-7 tx URI wrapping an unsigned envelope. The wallet shows every
 * operation and the human decides. Nothing here signs or broadcasts. */
function sep7TxUri(xdr, msg) {
  if (!xdr || typeof xdr !== 'string') throw new Error('unsigned XDR is required');
  const params = new URLSearchParams({
    xdr,
    network_passphrase: TESTNET_PASSPHRASE,
    msg: String(msg || 'MuxInvoice split').slice(0, 300),
  });
  return `web+stellar:tx?${params.toString()}`;
}

function validateSplitShares(shares) {
  if (!Array.isArray(shares) || shares.length === 0) throw new Error('split shares are required');
  for (const share of shares) {
    if (!Number.isInteger(share.percent) || share.percent <= 0 || share.percent > 100) {
      throw new Error('split percent must be a positive integer');
    }
    const dest = String(share.destination || '');
    const valid = StellarSdk.StrKey.isValidEd25519PublicKey(dest)
      || StellarSdk.StrKey.isValidMed25519PublicKey(dest);
    if (!valid) throw new Error(`invalid split destination: ${dest || '(empty)'}`);
  }
}

/**
 * Build the unsigned atomic split transaction for a paid invoice.
 * Source is the merchant wallet. Sequence must be the merchant account's
 * current Horizon sequence; the envelope carries sequence + 1 and a short
 * signing window, so a stale preview fails instead of settling late.
 * Returns base64 XDR with zero signatures plus a SEP-7 tx URI.
 */
function buildUnsignedSplitTx({ merchant, sequence, invoice, parts, timeoutSeconds = 300, nowSeconds }) {
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(merchant || '')) {
    throw new Error('merchant must be a G-address');
  }
  if (sequence == null || !/^\d+$/.test(String(sequence))) {
    throw new Error('current merchant sequence is required');
  }
  validateSplitShares(parts.map((part) => ({ percent: part.percent, destination: part.destination })));
  const asset = invoiceAsset(invoice);
  const stellarAsset = asset.code === 'USDC'
    ? new StellarSdk.Asset('USDC', USDC_TESTNET_ISSUER)
    : StellarSdk.Asset.native();
  const maxTime = (nowSeconds != null ? Number(nowSeconds) : Math.floor(Date.now() / 1000))
    + Number(timeoutSeconds);
  const account = new StellarSdk.Account(merchant, String(sequence));
  const builder = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: TESTNET_PASSPHRASE,
    timebounds: { minTime: 0, maxTime },
  });
  for (const part of parts) {
    xlmToStroops(part.amount);
    builder.addOperation(StellarSdk.Operation.payment({
      destination: part.destination,
      asset: stellarAsset,
      amount: String(part.amount),
    }));
  }
  const memo = `Mux split #${invoice.id}`.slice(0, 28);
  const tx = builder.addMemo(StellarSdk.Memo.text(memo)).build();
  if (tx.signatures.length !== 0) throw new Error('split preview must stay unsigned');
  const xdr = tx.toEnvelope().toXDR('base64');
  return {
    xdr,
    sep7TxUri: sep7TxUri(xdr, `MuxInvoice split for invoice #${invoice.id}`),
    feeStroops: tx.fee,
    sequence: tx.sequence,
    memo,
    expiresAt: new Date(maxTime * 1000).toISOString(),
    signatures: 0,
  };
}

/**
 * Auto-split proposal, ready only after the invoice reconciles as paid or
 * overpaid. Before that it returns ready:false with the live status, so a
 * split can never be prepared against money that has not arrived. The split
 * divides the amount actually received, exact to the stroop. When the
 * merchant sequence is supplied, an unsigned XDR preview and SEP-7 tx URI
 * are attached for the human signing gate. No keys, no signing, testnet.
 */
function autoSplitProposal({ merchant, invoice, payments, shares, sequence, timeoutSeconds, nowSeconds }) {
  validateSplitShares(shares);
  const reconciliation = reconcile(invoice, payments || []);
  const base = {
    invoiceId: String(invoice.id),
    status: reconciliation.status,
    received: reconciliation.received,
    expected: reconciliation.expected,
    asset: reconciliation.asset,
    assetIssuer: reconciliation.assetIssuer,
    matched: reconciliation.matched,
    signing: 'human',
    network: 'testnet',
  };
  if (reconciliation.status !== 'paid' && reconciliation.status !== 'overpaid') {
    return { ...base, ready: false, reason: `invoice is ${reconciliation.status}, split waits for full payment`, parts: [], unsignedTx: null };
  }
  const parts = splitStroops(xlmToStroops(reconciliation.received), shares)
    .map((part) => ({
      name: part.name || null,
      destination: part.destination,
      percent: part.percent,
      amount: part.amount,
      stroops: part.stroops.toString(),
    }));
  const unsignedTx = sequence != null
    ? buildUnsignedSplitTx({ merchant, sequence, invoice, parts, timeoutSeconds, nowSeconds })
    : null;
  return {
    ...base,
    ready: true,
    reason: unsignedTx
      ? 'paid in full, unsigned split ready for human signature'
      : 'paid in full, fetch the merchant sequence to build the unsigned split',
    parts,
    unsignedTx,
  };
}

module.exports = { xlmToStroops, stroopsToXlm, invoiceAddress, decodeInvoiceAddress, splitStroops, reconcile, sep7PayUri, invoiceShareLink, normalizeAsset, invoiceAsset, paymentMatchesAsset, sep7TxUri, buildUnsignedSplitTx, autoSplitProposal, paymentHistory, ASSETS, USDC_TESTNET_ISSUER, TESTNET_PASSPHRASE };
