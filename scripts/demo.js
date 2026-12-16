'use strict';
/**
 * End-to-end testnet demo. Creates fresh throwaway testnet accounts,
 * funds them from friendbot, then runs the full MuxInvoice flow:
 * invoice -> muxed address -> customer payment (no memo) ->
 * auto-reconciliation -> atomic team split.
 * Secrets are generated in memory, never printed, never written to disk.
 */
const fs = require('fs');
const path = require('path');
const StellarSdk = require('@stellar/stellar-sdk');
const { invoiceAddress, splitStroops, xlmToStroops } = require('../src/lib');
const { fundTestnet, submitPayment, submitSplit, checkInvoice, balance } = require('../src/stellar');

async function main() {
  const merchant = StellarSdk.Keypair.random();
  const customer = StellarSdk.Keypair.random();
  const designer = StellarSdk.Keypair.random();
  const developer = StellarSdk.Keypair.random();

  console.log('Funding fresh testnet accounts from friendbot...');
  for (const kp of [merchant, customer, designer, developer]) {
    await fundTestnet(kp.publicKey());
  }
  console.log('Merchant :', merchant.publicKey());
  console.log('Customer :', customer.publicKey());

  const invoice = {
    id: String(Date.now()),
    amount: '25',
    description: 'Logo design, final payment',
  };
  invoice.address = invoiceAddress(merchant.publicKey(), invoice.id);
  console.log(`\nInvoice #${invoice.id}: ${invoice.amount} XLM, ${invoice.description}`);
  console.log('Pay to muxed address:', invoice.address);
  console.log('No memo needed. The address itself carries the invoice number.');

  const before = await checkInvoice(merchant.publicKey(), invoice);
  console.log('\nBefore payment, reconciliation status:', before.status);

  const payTx = await submitPayment({
    sourceKeypair: customer,
    destination: invoice.address,
    amount: invoice.amount,
  });
  console.log('Customer paid. Tx hash:', payTx.hash);

  const after = await checkInvoice(merchant.publicKey(), invoice);
  console.log('After payment, reconciliation status:', after.status,
    `(received ${after.received} of ${after.expected} XLM)`);
  if (after.status !== 'paid') throw new Error('reconciliation did not reach paid');

  const parts = splitStroops(xlmToStroops(invoice.amount), [
    { name: 'designer', destination: designer.publicKey(), percent: 60 },
    { name: 'developer', destination: developer.publicKey(), percent: 40 },
  ]);
  console.log('\nSplitting to the team in one atomic transaction:');
  for (const p of parts) console.log(`  ${p.name}: ${p.amount} XLM (${p.percent}%)`);
  const splitTx = await submitSplit({
    sourceKeypair: merchant,
    parts,
    memo: `inv-${invoice.id}`,
  });
  console.log('Split settled. Tx hash:', splitTx.hash);
  console.log('Designer balance :', await balance(designer.publicKey()), 'XLM');
  console.log('Developer balance:', await balance(developer.publicKey()), 'XLM');

  const proof = {
    network: 'Stellar testnet',
    merchant: merchant.publicKey(),
    customer: customer.publicKey(),
    invoice,
    paymentTx: payTx.hash,
    splitTx: splitTx.hash,
    split: parts.map((p) => ({ name: p.name, destination: p.destination, percent: p.percent, amount: p.amount })),
    explorer: {
      payment: `https://stellar.expert/explorer/testnet/tx/${payTx.hash}`,
      split: `https://stellar.expert/explorer/testnet/tx/${splitTx.hash}`,
    },
    ranAt: new Date().toISOString(),
  };
  const out = path.join(__dirname, '..', 'demo-proof.json');
  fs.writeFileSync(out, JSON.stringify(proof, null, 2) + '\n');
  console.log('\nProof written to demo-proof.json');
  console.log('Verify:', proof.explorer.payment);
  console.log('Verify:', proof.explorer.split);
}

main().catch((err) => {
  console.error('Demo failed:', err.response?.data || err.message);
  process.exit(1);
});
