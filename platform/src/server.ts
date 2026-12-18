import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { initialize, pool } from './db.ts';

try {
  const config = loadConfig();
  await initialize(config);
  const server = createApp(config,process.env.BASE_PATH || '');
  server.listen(Number(process.env.PORT || 3000), process.env.HOST || '0.0.0.0');
  const stop = () => server.close(() => { void pool.end(); });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  console.error(error);
  await pool.end();
  process.exitCode = 1;
}
