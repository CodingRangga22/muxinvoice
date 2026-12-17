'use strict';
const StellarSdk = require('@stellar/stellar-sdk');
const { reconcile, normalizeAsset, USDC_TESTNET_ISSUER } = require('./lib');

const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';
const FRIENDBOT = 'https://friendbot.stellar.org';

function server() {
  return new StellarSdk.Horizon.Server(HORIZON_TESTNET);
}

/** Fund a fresh testnet account from friendbot. Testnet only, no real funds. */
async function fundTestnet(publicKey) {
  const res = await fetch(`${FRIENDBOT}/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`friendbot failed: ${res.status}`);
  return res.json();
}

function stellarAsset(asset) {
  const normalized = normalizeAsset(asset);
  return normalized.code === 'USDC'
    ? new StellarSdk.Asset('USDC', USDC_TESTNET_ISSUER)
    : StellarSdk.Asset.native();
}

async function submitPayment({ sourceKeypair, destination, amount, memo, asset }) {
  const srv = server();
  const account = await srv.loadAccount(sourceKeypair.publicKey());
  const builder = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: StellarSdk.Networks.TESTNET,
  }).addOperation(StellarSdk.Operation.payment({
    destination,
    asset: stellarAsset(asset),
    amount: String(amount),
  }));
  if (memo) builder.addMemo(StellarSdk.Memo.text(memo));
  const tx = builder.setTimeout(180).build();
  tx.sign(sourceKeypair);
  return srv.submitTransaction(tx);
}

/** One transaction, many payment operations: the team split settles atomically. */
async function submitSplit({ sourceKeypair, parts, memo, asset }) {
  const srv = server();
  const account = await srv.loadAccount(sourceKeypair.publicKey());
  const builder = new StellarSdk.TransactionBuilder(account, {
    fee: String(Number(StellarSdk.BASE_FEE) * parts.length),
    networkPassphrase: StellarSdk.Networks.TESTNET,
  });
  for (const part of parts) {
    builder.addOperation(StellarSdk.Operation.payment({
      destination: part.destination,
      asset: stellarAsset(part.asset || asset),
      amount: part.amount,
    }));
  }
  if (memo) builder.addMemo(StellarSdk.Memo.text(memo));
  const tx = builder.setTimeout(180).build();
  tx.sign(sourceKeypair);
  return srv.submitTransaction(tx);
}

/** Read recent payments to the merchant account and reconcile one invoice. */
async function checkInvoice(merchantPublicKey, invoice) {
  const page = await server().payments()
    .forAccount(merchantPublicKey)
    .order('desc')
    .limit(50)
    .call();
  return reconcile(invoice, page.records);
}

async function balance(publicKey, asset) {
  const normalized = normalizeAsset(asset);
  const account = await server().loadAccount(publicKey);
  const found = account.balances.find((b) => normalized.code === 'XLM'
    ? b.asset_type === 'native'
    : b.asset_type === 'credit_alphanum4' && b.asset_code === 'USDC' && b.asset_issuer === USDC_TESTNET_ISSUER);
  return found ? found.balance : '0';
}

module.exports = { HORIZON_TESTNET, fundTestnet, submitPayment, submitSplit, checkInvoice, balance, stellarAsset };
