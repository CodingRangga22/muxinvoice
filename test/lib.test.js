'use strict';
const test = require('node:test');
const assert = require('node:assert');
const StellarSdk = require('@stellar/stellar-sdk');
const { xlmToStroops, stroopsToXlm, invoiceAddress, decodeInvoiceAddress, splitStroops, reconcile } = require('../src/lib');

test('xlm <-> stroops round trip', () => {
  assert.equal(xlmToStroops('25'), 250000000n);
  assert.equal(xlmToStroops('0.0000001'), 1n);
  assert.equal(stroopsToXlm(250000000n), '25');
  assert.equal(stroopsToXlm(12345678n), '1.2345678');
  assert.throws(() => xlmToStroops('1.00000001'));
  assert.throws(() => xlmToStroops('-5'));
});

test('muxed invoice address round trips merchant and invoice id', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const address = invoiceAddress(merchant, '20261217001');
  assert.ok(address.startsWith('M'));
  const decoded = decodeInvoiceAddress(address);
  assert.equal(decoded.merchant, merchant);
  assert.equal(decoded.invoiceId, '20261217001');
  assert.notEqual(invoiceAddress(merchant, '1'), invoiceAddress(merchant, '2'));
});

test('split sums exactly, remainder to first recipient', () => {
  const parts = splitStroops(xlmToStroops('10'), [
    { name: 'a', percent: 33 }, { name: 'b', percent: 33 }, { name: 'c', percent: 34 },
  ]);
  const sum = parts.reduce((acc, p) => acc + p.stroops, 0n);
  assert.equal(sum, xlmToStroops('10'));
  assert.throws(() => splitStroops(100n, [{ percent: 50 }]));
});

test('reconcile matches by muxed id and reports status', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const invoice = { id: '777', amount: '25', address: invoiceAddress(merchant, '777') };
  const payment = (amount, id) => ({
    type: 'payment', asset_type: 'native', amount,
    to_muxed_id: id, to_muxed: invoiceAddress(merchant, id),
    transaction_hash: 'abc', from: 'Gcustomer',
  });
  assert.equal(reconcile(invoice, []).status, 'unpaid');
  assert.equal(reconcile(invoice, [payment('25.0000000', '999')]).status, 'unpaid');
  assert.equal(reconcile(invoice, [payment('10.0000000', '777')]).status, 'underpaid');
  assert.equal(reconcile(invoice, [payment('25.0000000', '777')]).status, 'paid');
  assert.equal(reconcile(invoice, [payment('30.0000000', '777')]).status, 'overpaid');
  const twoParts = reconcile(invoice, [payment('10.0000000', '777'), payment('15.0000000', '777')]);
  assert.equal(twoParts.status, 'paid');
  assert.equal(twoParts.matched.length, 2);
});
