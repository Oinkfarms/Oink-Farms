// Oink Farms API. Local runs use the Excel workbook; hosted runs use PostgreSQL.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');

const F = process.env.WORKBOOK_PATH || path.join(__dirname, 'data', 'oinkfarms.xlsx');
const SHEETS = ['Animals', 'Feed', 'Expenses', 'Investors', 'Orders'];
const CATEGORIES = ['Feed', 'Medicine', 'Labour', 'Electricity', 'Water', 'Transport', 'Repairs', 'Other'];
const production = process.env.NODE_ENV === 'production';
const password = process.env.ADMIN_PASSWORD || (production ? '' : 'oink123');
const sessionSecret = process.env.SESSION_SECRET || (production ? '' : crypto.randomBytes(32).toString('hex'));
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined
    })
  : null;
const workbookLibrary = () => require('xlsx');

if (production && !password) throw new Error('ADMIN_PASSWORD must be set in production.');
if (production && sessionSecret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters in production.');
if (production && !pool) throw new Error('DATABASE_URL must be set in production.');

const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const categories = ['Feed', 'Medicine', 'Labour', 'Electricity', 'Water', 'Transport', 'Repairs'];
const seed = () => ({
  Animals: [['Pen A', 'Piglets', 42, 12], ['Pen B', 'Weaners', 36, 28], ['Pen C', 'Growers', 30, 55], ['Pen D', 'Finishers', 24, 92], ['Pen E', 'Sows', 9, 170], ['Pen F', 'Boars', 2, 210]]
    .map((a, i) => ({ id: i + 1, pen: a[0], stage: a[1], count: a[2], avgWeightKg: a[3], notes: '' })),
  Feed: [['Starter Feed', 800, 500, 38, 'Sri Agro Traders', '919999900001'], ['Grower Feed', 1500, 1000, 32, 'Sri Agro Traders', '919999900001'], ['Finisher Feed', 420, 900, 29, 'Kurnool Feeds', '919999900002'], ['Mineral Mix', 60, 40, 85, 'Vet Care Supplies', '919999900003']]
    .map((f, i) => ({ id: i + 1, item: f[0], qtyKg: f[1], reorderKg: f[2], pricePerKg: f[3], supplier: f[4], phone: f[5] })),
  Expenses: Array.from({ length: 48 }, (_, i) => {
    const category = categories[(i * 5 + i % 3) % 7];
    return { id: i + 1, date: day(i * 3 + 1), category, description: category + ' purchase', amount: Math.round(1500 + ((i * 7919) % 9000) * (category === 'Feed' ? 2 : 1)), paidTo: 'Vendor ' + (i % 5 + 1) };
  }),
  Investors: [['Ravi Kumar', 500000, 120], ['Anitha Reddy', 300000, 90], ['Suresh Babu', 200000, 45]]
    .map((v, i) => ({ id: i + 1, name: v[0], amount: v[1], date: day(v[2]), notes: '' })),
  Orders: []
});

const saveWorkbook = db => {
  const XLSX = workbookLibrary();
  fs.mkdirSync(path.dirname(F), { recursive: true });
  const workbook = XLSX.utils.book_new();
  for (const name of SHEETS) XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(db[name]), name);
  XLSX.writeFile(workbook, F);
};
const loadWorkbook = () => {
  const XLSX = workbookLibrary();
  if (!fs.existsSync(F)) saveWorkbook(seed());
  const workbook = XLSX.readFile(F);
  return Object.fromEntries(SHEETS.map(name => [
    name,
    workbook.Sheets[name] ? XLSX.utils.sheet_to_json(workbook.Sheets[name]) : []
  ]));
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const invalid = message => { throw new HttpError(400, message); };
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || 'https://oinkfarms.github.io')
  .split(',').map(origin => origin.trim()).filter(Boolean));
if (!production) {
  allowedOrigins.add('http://localhost:3000');
  allowedOrigins.add('http://127.0.0.1:3000');
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && !allowedOrigins.has(origin)) return res.status(403).json({ error: 'This website is not allowed to access the farm API.' });
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Token');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/admin', express.static(path.join(__dirname, 'admin')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'admin', 'index.html')));
app.get('/admin/', (req, res) => res.sendFile(path.join(__dirname, 'admin', 'index.html')));

function signToken(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', sessionSecret).update(encoded).digest('base64url');
  return encoded + '.' + signature;
}

function verifyToken(token) {
  if (typeof token !== 'string') return false;
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) return false;
  const expected = crypto.createHmac('sha256', sessionSecret).update(encoded).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return actual.length === expected.length
      && crypto.timingSafeEqual(actual, expected)
      && Number.isInteger(payload.exp)
      && payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' }
});

app.get('/health', asyncRoute(async (req, res) => {
  if (pool) await pool.query('SELECT 1');
  res.json({ ok: true, storage: pool ? 'postgres' : 'local-workbook' });
}));

app.post('/api/login', loginLimiter, (req, res) => {
  const supplied = crypto.createHash('sha256').update(String(req.body?.password ?? '')).digest();
  const expected = crypto.createHash('sha256').update(password).digest();
  if (!crypto.timingSafeEqual(supplied, expected)) return res.status(401).json({ error: 'Wrong password' });
  const token = signToken({ exp: Math.floor(Date.now() / 1000) + 8 * 60 * 60 });
  res.json({ token });
});

app.use('/api', (req, res, next) => {
  if (!verifyToken(req.get('x-token'))) return res.status(401).json({ error: 'Please log in' });
  next();
});

async function readAll() {
  if (!pool) return loadWorkbook();
  const result = await pool.query('SELECT sheet, id, row_data FROM farm_rows ORDER BY id');
  const data = Object.fromEntries(SHEETS.map(name => [name, []]));
  for (const entry of result.rows) data[entry.sheet].push({ ...entry.row_data, id: Number(entry.id) });
  return data;
}

function sheetFor(req, res, next) {
  if (!SHEETS.includes(req.params.sheet)) return res.status(404).json({ error: 'No such sheet' });
  req.sheet = req.params.sheet;
  next();
}

const FIELD_TYPES = {
  Animals: { strings: ['pen', 'stage', 'notes'], numbers: ['count', 'avgWeightKg'], required: ['pen', 'stage', 'count', 'avgWeightKg'] },
  Feed: { strings: ['item', 'supplier', 'phone'], numbers: ['qtyKg', 'reorderKg', 'pricePerKg'], required: ['item', 'qtyKg', 'reorderKg', 'pricePerKg', 'supplier'] },
  Expenses: { strings: ['date', 'category', 'description', 'paidTo'], numbers: ['amount'], required: ['date', 'category', 'description', 'amount', 'paidTo'] },
  Investors: { strings: ['name', 'date', 'notes'], numbers: ['amount'], required: ['name', 'amount', 'date'] },
  Orders: { strings: ['date', 'item', 'supplier', 'status'], numbers: ['qtyKg', 'estCost'], required: ['date', 'item', 'supplier', 'status', 'qtyKg', 'estCost'] }
};

function cleanRow(sheet, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Entry must be an object.');
  const schema = FIELD_TYPES[sheet];
  const row = {};
  for (const field of schema.strings) {
    if (input[field] !== undefined) {
      if (typeof input[field] !== 'string' && typeof input[field] !== 'number') invalid(`Invalid value for ${field}.`);
      row[field] = String(input[field]).trim();
      if (row[field].length > 500) invalid(`${field} is too long.`);
    }
  }
  for (const field of schema.numbers) {
    if (input[field] !== undefined) {
      row[field] = Number(input[field]);
      if (!Number.isFinite(row[field]) || row[field] < 0) invalid(`${field} must be a non-negative number.`);
    }
  }
  for (const field of schema.required) {
    if (row[field] === undefined || row[field] === '') invalid(`${field} is required.`);
  }
  if (row.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) invalid('Date must use YYYY-MM-DD format.');
  if (sheet === 'Expenses' && !CATEGORIES.includes(row.category)) invalid('Choose a valid expense category.');
  if (sheet === 'Orders' && !['Pending', 'Delivered'].includes(row.status)) invalid('Choose a valid order status.');
  return row;
}

async function createRow(sheet, input) {
  const row = cleanRow(sheet, input);
  if (!pool) {
    const data = loadWorkbook();
    const id = Math.max(0, ...data[sheet].map(item => Number(item.id) || 0)) + 1;
    const created = { id, ...row };
    data[sheet].push(created);
    saveWorkbook(data);
    return created;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sequence = await client.query(
      'INSERT INTO farm_sequences (sheet, next_id) VALUES ($1, 1) ON CONFLICT (sheet) DO UPDATE SET next_id = farm_sequences.next_id + 1 RETURNING next_id',
      [sheet]
    );
    const id = Number(sequence.rows[0].next_id);
    const result = await client.query(
      'INSERT INTO farm_rows (sheet, id, row_data) VALUES ($1, $2, $3::jsonb) RETURNING row_data',
      [sheet, id, JSON.stringify(row)]
    );
    await client.query('COMMIT');
    return { ...result.rows[0].row_data, id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function updateRow(sheet, id, input) {
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Invalid entry ID.');
  if (!pool) {
    const data = loadWorkbook();
    const index = data[sheet].findIndex(item => Number(item.id) === id);
    if (index < 0) throw new HttpError(404, 'Not found');
    const merged = cleanRow(sheet, { ...data[sheet][index], ...input });
    data[sheet][index] = { ...merged, id };
    saveWorkbook(data);
    return data[sheet][index];
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT row_data FROM farm_rows WHERE sheet = $1 AND id = $2 FOR UPDATE', [sheet, id]);
    if (!current.rowCount) throw new HttpError(404, 'Not found');
    const merged = cleanRow(sheet, { ...current.rows[0].row_data, ...input });
    const result = await client.query(
      'UPDATE farm_rows SET row_data = $3::jsonb WHERE sheet = $1 AND id = $2 RETURNING row_data',
      [sheet, id, JSON.stringify(merged)]
    );
    await client.query('COMMIT');
    return { ...result.rows[0].row_data, id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function deleteRow(sheet, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Invalid entry ID.');
  if (!pool) {
    const data = loadWorkbook();
    const current = data[sheet];
    data[sheet] = current.filter(item => Number(item.id) !== id);
    if (data[sheet].length === current.length) throw new HttpError(404, 'Not found');
    saveWorkbook(data);
    return;
  }
  const result = await pool.query('DELETE FROM farm_rows WHERE sheet = $1 AND id = $2', [sheet, id]);
  if (!result.rowCount) throw new HttpError(404, 'Not found');
}

app.get('/api/data', asyncRoute(async (req, res) => res.json(await readAll())));
app.post('/api/:sheet', sheetFor, asyncRoute(async (req, res) => {
  res.json(await createRow(req.sheet, req.body));
}));
app.put('/api/:sheet/:id', sheetFor, asyncRoute(async (req, res) => {
  res.json(await updateRow(req.sheet, Number(req.params.id), req.body));
}));
app.delete('/api/:sheet/:id', sheetFor, asyncRoute(async (req, res) => {
  await deleteRow(req.sheet, Number(req.params.id));
  res.json({ ok: true });
}));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  console.error('Request failed:', error);
  res.status(500).json({ error: 'The request could not be completed. Check the server logs.' });
});

async function start() {
  if (pool) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS farm_rows (
        sheet TEXT NOT NULL,
        id BIGINT NOT NULL,
        row_data JSONB NOT NULL,
        PRIMARY KEY (sheet, id)
      );
      CREATE TABLE IF NOT EXISTS farm_sequences (
        sheet TEXT PRIMARY KEY,
        next_id BIGINT NOT NULL
      );
    `);
    pool.on('error', error => console.error('Database pool error:', error));
  }
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => console.log(`Oink Farms API running on port ${port}`));
}

start().catch(error => {
  console.error('Unable to start Oink Farms API:', error);
  process.exitCode = 1;
});
