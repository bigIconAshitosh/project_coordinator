import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';

// Parse BIGINT (INT8, OID 20) as JS Number to match SQLite/JSON numeric fields.
pg.types.setTypeParser(20, value => (value === null ? null : Number(value)));

const txStorage = new AsyncLocalStorage();

// Convert positional '?' placeholders (outside single-quoted strings) to PostgreSQL '$1, $2, ...'.
export function toPgSql(sql) {
  let index = 0;
  let inSingle = false;
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingle && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
      out += ch;
    } else if (ch === '?' && !inSingle) {
      out += '$' + (++index);
    } else {
      out += ch;
    }
  }
  return out;
}

export function resolveDatabaseConfig(env = process.env) {
  const mode = (env.NODE_ENV === 'production' || env.APP_ENV === 'prod') ? 'prod' : 'dev';
  const connectionString = mode === 'prod'
    ? env.DATABASE_URL
    : (env.DEV_DATABASE_URL || env.DATABASE_URL);
  if (!connectionString) {
    throw new Error(mode === 'prod'
      ? 'DATABASE_URL is required in prod mode'
      : 'DEV_DATABASE_URL or DATABASE_URL is required in dev mode');
  }
  const url = new URL(connectionString);
  const sslMode = url.searchParams.get('sslmode')?.toLowerCase();
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  const useSsl = sslMode === 'disable'
    ? false
    : (mode === 'prod' || (!isLocal && sslMode !== 'disable') || sslMode === 'require');
  return {
    mode,
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: true } : false
  };
}

function wrapPool(pool, mode) {
  const exec = async (sql, params = []) => {
    const client = txStorage.getStore();
    const target = client ?? pool;
    return target.query(toPgSql(sql), params);
  };
  return {
    mode,
    pool,
    async get(sql, ...params) {
      const result = await exec(sql, params);
      return result.rows[0];
    },
    async all(sql, ...params) {
      const result = await exec(sql, params);
      return result.rows;
    },
    async run(sql, ...params) {
      const result = await exec(sql, params);
      return { changes: result.rowCount ?? 0, rows: result.rows };
    },
    async exec(sql) {
      const client = txStorage.getStore();
      const target = client ?? pool;
      return target.query(sql);
    },
    prepare(sql) {
      return {
        get: (...params) => this.get(sql, ...params),
        all: (...params) => this.all(sql, ...params),
        run: (...params) => this.run(sql, ...params)
      };
    },
    async close() {
      await pool.end();
    }
  };
}

export async function openStore(config = resolveDatabaseConfig()) {
  const pool = new pg.Pool({
    connectionString: config.connectionString,
    ssl: config.ssl,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });
  const db = wrapPool(pool, config.mode);
  const schema = readFileSync(new URL('./pg-schema.sql', import.meta.url), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(schema);
    await client.query(
      'INSERT INTO schema_migrations(version, applied_at) VALUES(12, $1) ON CONFLICT(version) DO NOTHING',
      [Date.now()]
    );
    await client.query('COMMIT');
    return db;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    await pool.end().catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function atomic(db, action) {
  // Reuse the outer transaction client if already inside atomic().
  if (txStorage.getStore()) return action();
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const result = await txStorage.run(client, action);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
