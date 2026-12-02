const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { Pool } = require('pg');

const file = path.resolve(process.argv[2] || path.join(__dirname, 'data', 'oinkfarms.xlsx'));
const sheets = ['Animals', 'Feed', 'Expenses', 'Investors', 'Orders'];

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the private hosted database URL before importing.');
  if (!fs.existsSync(file)) throw new Error(`Workbook not found: ${file}`);

  const workbook = XLSX.readFile(file);
  const data = Object.fromEntries(sheets.map(sheet => [
    sheet,
    workbook.Sheets[sheet] ? XLSX.utils.sheet_to_json(workbook.Sheets[sheet]) : []
  ]));
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined
  });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [84726109]);
    const existing = await client.query('SELECT COUNT(*)::bigint AS count FROM farm_rows');
    if (Number(existing.rows[0].count) > 0) {
      throw new Error('The hosted farm database is not empty. Import stopped without changing any records.');
    }

    const imported = {};
    for (const sheet of sheets) {
      let maxId = 0;
      for (let index = 0; index < data[sheet].length; index++) {
        const source = data[sheet][index];
        const id = Number(source.id) || index + 1;
        if (!Number.isSafeInteger(id) || id < 1) throw new Error(`Invalid row ID in ${sheet}.`);
        const { id: ignoredId, ...row } = source;
        await client.query(
          'INSERT INTO farm_rows (sheet, id, row_data) VALUES ($1, $2, $3::jsonb)',
          [sheet, id, JSON.stringify(row)]
        );
        maxId = Math.max(maxId, id);
      }
      if (maxId > 0) {
        await client.query(
          'INSERT INTO farm_sequences (sheet, next_id) VALUES ($1, $2) ON CONFLICT (sheet) DO UPDATE SET next_id = EXCLUDED.next_id',
          [sheet, maxId + 1]
        );
      }
      imported[sheet] = data[sheet].length;
    }
    await client.query('COMMIT');
    for (const [sheet, count] of Object.entries(imported)) console.log(`${sheet}: ${count} rows imported`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error('Workbook import failed:', error.message);
  process.exitCode = 1;
});
