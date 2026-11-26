import { describe, expect, it } from 'vitest';
import { toPostgres } from '../src/db';

describe('toPostgres', () => {
  it('numbers placeholders in order', () => {
    expect(toPostgres('SELECT * FROM users WHERE id = ? AND email = ?'))
      .toBe('SELECT * FROM users WHERE id = $1 AND email = $2');
  });

  it('leaves question marks inside string literals alone', () => {
    expect(toPostgres("SELECT 'why?' AS q, id FROM t WHERE id = ?"))
      .toBe("SELECT 'why?' AS q, id FROM t WHERE id = $1");
  });

  it('stores timestamps as UTC text so both databases format them the same', () => {
    expect(toPostgres('UPDATE tags SET claimed_at = CURRENT_TIMESTAMP WHERE code = ?'))
      .toBe("UPDATE tags SET claimed_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') WHERE code = $1");
  });

  it("translates SQLite's datetime('now', offset)", () => {
    expect(toPostgres("SELECT 1 WHERE created_at > datetime('now', '-5 minutes')"))
      .toBe("SELECT 1 WHERE created_at > to_char((now() at time zone 'utc') + interval '-5 minutes', 'YYYY-MM-DD HH24:MI:SS')");
  });

  it('maps DATETIME columns to TEXT and rowid to ctid', () => {
    expect(toPostgres('CREATE TABLE t (at DATETIME)')).toBe('CREATE TABLE t (at TEXT)');
    expect(toPostgres('ORDER BY created_at DESC, rowid DESC')).toBe('ORDER BY created_at DESC, ctid DESC');
  });
});
