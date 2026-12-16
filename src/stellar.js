'use strict';
const StellarSdk = require('@stellar/stellar-sdk');
const { reconcile } = require('./lib');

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

async function submitPayment({ sourceKeypair, destination, amount, memo }) {
  const srv = server();
  const account = await srv.loadAccount(sourceKeypair.publicKey());
  const builder = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: StellarSdk.Networks.TESTNET,
  }).addOperation(StellarSdk.Operation.payment({
    destination,
    asset: StellarSdk.Asset.native(),
    amount: String(amount),
  }));
  if (memo) builder.addMemo(StellarSdk.Memo.text(memo));
  const tx = builder.setTimeout(180).build();
  tx.sign(sourceKeypair);
  return srv.submitTransaction(tx);
}

/** One transaction, many payment operations: the team split settles atomically. */
async function submitSplit({ sourceKeypair, parts, memo }) {
  const srv = server();
  const account = await srv.loadAccount(sourceKeypair.publicKey());
  const builder = new StellarSdk.TransactionBuilder(account, {
    fee: String(Number(StellarSdk.BASE_FEE) * parts.length),
    networkPassphrase: StellarSdk.Networks.TESTNET,
  });
  for (const part of parts) {
    builder.addOperation(StellarSdk.Operation.payment({
      destination: part.destination,
      asset: StellarSdk.Asset.native(),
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

async function balance(publicKey) {
  const account = await server().loadAccount(publicKey);
  const native = account.balances.find((b) => b.asset_type === 'native');
  return native ? native.balance : '0';
}

module.exports = { HORIZON_TESTNET, fundTestnet, submitPayment, submitSplit, checkInvoice, balance };
