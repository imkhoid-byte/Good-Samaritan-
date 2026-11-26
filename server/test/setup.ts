// Picks the database for the test run:
//   TEST_PG_URL set → a real Postgres server, through the same adapter Netlify DB uses
//   otherwise       → a fresh SQLite file
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Pool } from 'pg';
import { postgresDb, useDb } from '../src/db';

if (process.env.TEST_PG_URL) {
  const pool = new Pool({ connectionString: process.env.TEST_PG_URL });
  useDb(postgresDb({
    query: (text, params) => pool.query(text, params),
    async transaction(queries) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const results = [];
        for (const q of queries) results.push(await client.query(q.text, q.params));
        await client.query('COMMIT');
        return results;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  }));
} else {
  process.env.SQLITE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'gs-test-')), 'test.db')}`;
}
