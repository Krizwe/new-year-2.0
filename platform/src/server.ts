import pg from 'pg';
import { createApp } from './app.ts';

const pool = new pg.Pool({
  max: 4,
  connectionTimeoutMillis: 2000,
  query_timeout: 2000,
});
pool.on('error', (error: Error) => console.error('PostgreSQL:', error.message));

const server = createApp(async () => {
  await pool.query('SELECT 1');
});

server.listen(3000, '0.0.0.0');

function stop() {
  server.close(() => { void pool.end(); });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
