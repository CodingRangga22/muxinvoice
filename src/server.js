'use strict';
/**
 * Tiny zero-dependency dashboard server.
 * Set MERCHANT_PUBLIC_KEY to your Stellar testnet G-address.
 * Invoices are kept in data/invoices.json (local demo store).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { invoiceAddress, normalizeAsset } = require('./lib');
const { checkInvoice, prepareAutoSplit, invoiceHistory } = require('./stellar');

const PORT = process.env.PORT || 4173;
const MERCHANT = process.env.MERCHANT_PUBLIC_KEY || '';
const DATA_FILE = path.join(__dirname, '..', 'data', 'invoices.json');
const INDEX = path.join(__dirname, '..', 'public', 'index.html');

function loadInvoices() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { return []; }
}
function saveInvoices(list) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2));
}
function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(fs.readFileSync(INDEX));
    }
    if (url.pathname === '/api/invoices' && req.method === 'GET') {
      const list = loadInvoices();
      for (const inv of list) {
        if (MERCHANT) inv.history = await invoiceHistory(MERCHANT, inv).catch(() => null); inv.reconciliation = inv.history;
      }
      return json(res, 200, { merchant: MERCHANT || null, invoices: list });
    }
    if (url.pathname === '/api/invoices' && req.method === 'POST') {
      if (!MERCHANT) return json(res, 400, { error: 'MERCHANT_PUBLIC_KEY is not set' });
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => { try {
        const { amount, description, asset, splitShares } = JSON.parse(body || '{}');
        const normalizedAsset = normalizeAsset(asset);
        if (!amount || Number(amount) <= 0) return json(res, 400, { error: 'amount must be positive' });
        const invoice = {
          id: String(Date.now()),
          amount: String(amount),
          asset: normalizedAsset.code,
          assetIssuer: normalizedAsset.issuer,
          description: String(description || ''),
          splitShares: Array.isArray(splitShares) ? splitShares : null,
          createdAt: new Date().toISOString(),
        };
        invoice.address = invoiceAddress(MERCHANT, invoice.id);
        const list = loadInvoices();
        list.unshift(invoice);
        saveInvoices(list);
        json(res, 201, invoice);
      } catch (err) { json(res, 400, { error: err.message }); } });
      return;
    }

    const historyMatch = url.pathname.match(/^\/api\/invoices\/(\d+)\/history$/);
    if (historyMatch && req.method === 'GET') {
      if (!MERCHANT) return json(res, 400, { error: 'MERCHANT_PUBLIC_KEY is not set' });
      const invoice = loadInvoices().find((inv) => String(inv.id) === historyMatch[1]);
      if (!invoice) return json(res, 404, { error: 'invoice not found' });
      return json(res, 200, await invoiceHistory(MERCHANT, invoice));
    }
    const splitMatch = url.pathname.match(/^\/api\/invoices\/(\d+)\/split-proposal$/);
    if (splitMatch && req.method === 'POST') {
      if (!MERCHANT) return json(res, 400, { error: 'MERCHANT_PUBLIC_KEY is not set' });
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => { try {
        const invoice = loadInvoices().find((inv) => String(inv.id) === splitMatch[1]);
        if (!invoice) return json(res, 404, { error: 'invoice not found' });
        const { shares } = JSON.parse(body || '{}');
        const proposal = await prepareAutoSplit(MERCHANT, invoice, shares || invoice.splitShares);
        json(res, 200, proposal);
      } catch (err) { json(res, 400, { error: err.message }); } });
      return;
    }
    json(res, 404, { error: 'not found' });
  } catch (err) {
    json(res, 500, { error: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`MuxInvoice dashboard on http://localhost:${PORT}`);
  console.log(MERCHANT ? `Merchant: ${MERCHANT}` : 'Set MERCHANT_PUBLIC_KEY to enable invoices.');
});
