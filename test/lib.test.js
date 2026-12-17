'use strict';
const test = require('node:test');
const assert = require('node:assert');
const StellarSdk = require('@stellar/stellar-sdk');
const { xlmToStroops, stroopsToXlm, invoiceAddress, decodeInvoiceAddress, splitStroops, reconcile, sep7PayUri, invoiceShareLink, normalizeAsset, paymentHistory, USDC_TESTNET_ISSUER } = require('../src/lib');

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

test('SEP-7 pay URI carries muxed destination, amount, testnet, no memo', () => {
  const merchant = 'GDIYRDYBW772IF2LL2IJFPQCTQPRBCNF7WE6ZVLP2Z6CPQOF5WMWPUWZ';
  const invoice = { id: '1797454880102', amount: '25', address: invoiceAddress(merchant, '1797454880102') };
  const uri = sep7PayUri(invoice);
  assert.ok(uri.startsWith('web+stellar:pay?'));
  const q = new URLSearchParams(uri.split('?')[1]);
  assert.equal(q.get('destination'), 'MDIYRDYBW772IF2LL2IJFPQCTQPRBCNF7WE6ZVLP2Z6CPQOF5WMWOAAAAGRIBKG5M37QC');
  assert.equal(q.get('amount'), '25');
  assert.equal(q.get('network_passphrase'), 'Test SDF Network ; September 2015');
  assert.equal(q.get('memo'), null);
  assert.throws(() => sep7PayUri({ ...invoice, address: merchant }));
  assert.throws(() => sep7PayUri({ ...invoice, amount: '1.00000001' }));
});

test('shareable invoice link round trips through query params', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const invoice = { id: '1044', amount: '40', address: invoiceAddress(merchant, '1044'), who: 'Sara', desc: 'landing page' };
  const link = invoiceShareLink('https://muxinvoice.ranswebthree.workers.dev/', invoice);
  const url = new URL(link);
  assert.equal(url.pathname, '/pay');
  assert.equal(url.searchParams.get('id'), '1044');
  assert.equal(url.searchParams.get('amount'), '40');
  assert.equal(url.searchParams.get('to'), invoice.address);
  assert.equal(url.searchParams.get('who'), 'Sara');
  assert.equal(url.searchParams.get('desc'), 'landing page');
});


test('USDC testnet asset is explicit and rejects other issuers', () => {
  assert.deepEqual(normalizeAsset('USDC'), {
    code: 'USDC', issuer: USDC_TESTNET_ISSUER, label: 'USDC (Circle testnet)',
  });
  assert.equal(USDC_TESTNET_ISSUER, 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
  assert.throws(() => normalizeAsset({ code: 'USDC', issuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF' }));
  assert.throws(() => normalizeAsset('EURC'));
});

test('reconcile USDC only counts Circle testnet USDC for the muxed id', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const invoice = { id: '888', amount: '12.5', asset: 'USDC', address: invoiceAddress(merchant, '888') };
  const base = { type: 'payment', to_muxed_id: '888', to_muxed: invoice.address, transaction_hash: 'usdc', from: 'Gcustomer' };
  const usdc = (amount, issuer = USDC_TESTNET_ISSUER) => ({
    ...base, amount, asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: issuer,
  });
  const xlm = { ...base, amount: '12.5000000', asset_type: 'native' };
  assert.equal(reconcile(invoice, [xlm]).status, 'unpaid');
  assert.equal(reconcile(invoice, [usdc('12.5000000', 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF')]).status, 'unpaid');
  assert.equal(reconcile(invoice, [usdc('5.0000000')]).status, 'underpaid');
  const paid = reconcile(invoice, [usdc('5.0000000'), usdc('7.5000000'), xlm]);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.asset, 'USDC');
  assert.equal(paid.assetIssuer, USDC_TESTNET_ISSUER);
  assert.equal(paid.matched.length, 2);
});

test('SEP-7 and share link carry USDC code and issuer', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const invoice = { id: '1045', amount: '40', asset: 'USDC', address: invoiceAddress(merchant, '1045'), who: 'Sara', desc: 'landing page' };
  const q = new URLSearchParams(sep7PayUri(invoice).split('?')[1]);
  assert.equal(q.get('asset_code'), 'USDC');
  assert.equal(q.get('asset_issuer'), USDC_TESTNET_ISSUER);
  assert.equal(q.get('memo'), null);
  const url = new URL(invoiceShareLink('https://muxinvoice.ranswebthree.workers.dev', invoice));
  assert.equal(url.searchParams.get('asset'), 'USDC');
  assert.equal(url.searchParams.get('asset_issuer'), USDC_TESTNET_ISSUER);
});

const { autoSplitProposal } = require('../src/lib');

test('auto-split waits until the invoice is paid in full', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const designer = StellarSdk.Keypair.random().publicKey();
  const developer = StellarSdk.Keypair.random().publicKey();
  const invoice = { id: '555', amount: '25', address: invoiceAddress(merchant, '555') };
  const shares = [
    { name: 'designer', destination: designer, percent: 60 },
    { name: 'developer', destination: developer, percent: 40 },
  ];
  const payment = (amount) => ({
    type: 'payment', asset_type: 'native', amount,
    to_muxed_id: '555', to_muxed: invoice.address,
    transaction_hash: 'split-test', from: 'Gcustomer',
  });
  const unpaid = autoSplitProposal({ merchant, invoice, payments: [], shares, sequence: '100' });
  assert.equal(unpaid.ready, false);
  assert.equal(unpaid.status, 'unpaid');
  assert.equal(unpaid.unsignedTx, null);
  const underpaid = autoSplitProposal({ merchant, invoice, payments: [payment('10.0000000')], shares, sequence: '100' });
  assert.equal(underpaid.ready, false);
  assert.equal(underpaid.status, 'underpaid');
  assert.deepEqual(underpaid.parts, []);
});

test('auto-split after paid builds an unsigned atomic XDR for human signing', () => {
  const merchant = 'GDIYRDYBW772IF2LL2IJFPQCTQPRBCNF7WE6ZVLP2Z6CPQOF5WMWPUWZ';
  const invoice = { id: '1797454880102', amount: '25', address: invoiceAddress(merchant, '1797454880102') };
  const shares = [
    { name: 'designer', destination: 'GDX3FQI7M7VGZFR5X47EDLIDJ5B54BSHFVRWUQZQG75PCZEHJNAX5H6W', percent: 60 },
    { name: 'developer', destination: 'GB5PFEF2S2RBJBAHVUPE6ISI7IRMU3OLSV4YBECT7W25KX4K26F2JE6G', percent: 40 },
  ];
  const payments = [{
    type: 'payment', asset_type: 'native', amount: '25.0000000',
    to_muxed_id: '1797454880102', to_muxed: invoice.address,
    transaction_hash: 'a7f7a83603095b648c9d52712bc39849097e993104a2776dfb680d4ba5bd4b84', from: 'Gcustomer',
  }];
  const proposal = autoSplitProposal({
    merchant, invoice, payments, shares, sequence: '12345', nowSeconds: 1893455700, timeoutSeconds: 300,
  });
  assert.equal(proposal.ready, true);
  assert.equal(proposal.signing, 'human');
  assert.deepEqual(proposal.parts.map((p) => [p.name, p.amount]), [['designer', '15'], ['developer', '10']]);
  assert.equal(proposal.unsignedTx.signatures, 0);
  assert.equal(proposal.unsignedTx.sequence, '12346');
  assert.equal(proposal.unsignedTx.feeStroops, '200');
  const tx = StellarSdk.TransactionBuilder.fromXDR(proposal.unsignedTx.xdr, StellarSdk.Networks.TESTNET);
  assert.equal(tx.source, merchant);
  assert.equal(tx.signatures.length, 0);
  assert.deepEqual(tx.operations.map((op) => [op.destination, op.amount, op.asset.code]), [
    [shares[0].destination, '15.0000000', 'XLM'],
    [shares[1].destination, '10.0000000', 'XLM'],
  ]);
  const uri = new URLSearchParams(proposal.unsignedTx.sep7TxUri.split('?')[1]);
  assert.ok(proposal.unsignedTx.sep7TxUri.startsWith('web+stellar:tx?'));
  assert.equal(uri.get('xdr'), proposal.unsignedTx.xdr);
  assert.equal(uri.get('network_passphrase'), 'Test SDF Network ; September 2015');
});

test('auto-split overpaid divides received, USDC stays asset-exact, bad destination rejected', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const a = StellarSdk.Keypair.random().publicKey();
  const b = StellarSdk.Keypair.random().publicKey();
  const invoice = { id: '999', amount: '40', asset: 'USDC', address: invoiceAddress(merchant, '999') };
  const shares = [
    { name: 'designer', destination: a, percent: 60 },
    { name: 'developer', destination: b, percent: 40 },
  ];
  const payments = [{
    type: 'payment', asset_type: 'credit_alphanum4', asset_code: 'USDC',
    asset_issuer: USDC_TESTNET_ISSUER, amount: '41.0000000',
    to_muxed_id: '999', to_muxed: invoice.address,
    transaction_hash: 'usdc-over', from: 'Gcustomer',
  }];
  const proposal = autoSplitProposal({ merchant, invoice, payments, shares, sequence: '7' });
  assert.equal(proposal.status, 'overpaid');
  assert.equal(proposal.ready, true);
  assert.deepEqual(proposal.parts.map((p) => p.amount), ['24.6', '16.4']);
  const tx = StellarSdk.TransactionBuilder.fromXDR(proposal.unsignedTx.xdr, StellarSdk.Networks.TESTNET);
  assert.equal(tx.operations[0].asset.code, 'USDC');
  assert.equal(tx.operations[0].asset.issuer, USDC_TESTNET_ISSUER);
  assert.throws(() => autoSplitProposal({
    merchant, invoice, payments, sequence: '7',
    shares: [{ name: 'x', destination: 'not-an-address', percent: 100 }],
  }));
  const noSequence = autoSplitProposal({ merchant, invoice, payments, shares });
  assert.equal(noSequence.ready, true);
  assert.equal(noSequence.unsignedTx, null);
});

test('payment history timeline is oldest first with running total and status', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const invoice = { id: '777', amount: '25', address: invoiceAddress(merchant, '777') };
  const pay = (amount, hash, created_at, extra={}) => ({ type:'payment', asset_type:'native', amount,
    to_muxed_id:'777', to_muxed:invoice.address, transaction_hash:hash, from:'Gcustomer', created_at, ...extra });
  const history = paymentHistory(invoice, [
    pay('15.0000000','second','2026-12-18T01:00:00Z'),
    pay('10.0000000','first','2026-12-18T00:00:00Z'),
    pay('99.0000000','wrong-id','2026-12-18T02:00:00Z',{to_muxed_id:'778',to_muxed:invoiceAddress(merchant,'778')}),
    { type:'payment', asset_type:'credit_alphanum4', asset_code:'USDC', asset_issuer:USDC_TESTNET_ISSUER,
      amount:'25.0000000', to_muxed_id:'777', to_muxed:invoice.address, transaction_hash:'wrong-asset', from:'Gcustomer' },
  ]);
  assert.equal(history.status,'paid');
  assert.equal(history.received,'25');
  assert.equal(history.remaining,'0');
  assert.equal(history.paymentCount,2);
  assert.deepEqual(history.timeline.map(e=>[e.hash,e.amount,e.runningTotal,e.statusAfter]),
    [['first','10','10','underpaid'],['second','15','25','paid']]);
});

test('payment history unpaid and overpaid remaining', () => {
  const merchant = StellarSdk.Keypair.random().publicKey();
  const invoice = { id:'888', amount:'10', asset:'USDC', address:invoiceAddress(merchant,'888') };
  assert.deepEqual(paymentHistory(invoice,[]).timeline,[]);
  assert.equal(paymentHistory(invoice,[]).remaining,'10');
  const over = paymentHistory(invoice,[{type:'payment',asset_type:'credit_alphanum4',asset_code:'USDC',
    asset_issuer:USDC_TESTNET_ISSUER,amount:'12.5000000',to_muxed_id:'888',to_muxed:invoice.address,
    transaction_hash:'over',from:'Gcustomer',created_at:'2026-12-18T00:00:00Z'}]);
  assert.equal(over.status,'overpaid');
  assert.equal(over.remaining,'0');
  assert.equal(over.timeline[0].statusAfter,'overpaid');
});
