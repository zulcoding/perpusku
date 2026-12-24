import mysql from 'mysql2/promise';

const url = process.env.TEST_MARIADB_URL;
if (!url?.trim()) throw new Error('TEST_MARIADB_URL is required for the MariaDB smoke check');

const conn = await mysql.createConnection({ uri: url, connectTimeout: 5000 });
try {
  const [[ping]] = await conn.query({ sql: 'SELECT 1 AS ok', timeout: 5000 });
  const [[row]] = await conn.query({ sql: 'SELECT VERSION() AS version', timeout: 5000 });
  if (ping?.ok !== 1 || !/^10\.11\.\d+.*-MariaDB\b/i.test(row?.version ?? '')) {
    throw new Error(`Expected a responsive MariaDB 10.11 server, got ${row?.version ?? 'no version'}`);
  }
  console.log(`MariaDB smoke check passed (${row.version})`);
} finally {
  await conn.end();
}
