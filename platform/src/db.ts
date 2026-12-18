import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';

export const rehearsal = new AsyncLocalStorage<boolean>();
export let practicePath = '';

export function gameQuery(sql: string, args: unknown[] = []) {
  return rehearsal.getStore() ? transaction(client=>client.query(sql,args)) : pool.query(sql,args);
}
import { readFileSync } from 'node:fs';
import type { GameConfig } from './config.ts';

export const pool = new pg.Pool({ max: 8, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
pool.on('error', error => console.error('PostgreSQL:', error.message));

export async function transaction<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (rehearsal.getStore()) await client.query('SET LOCAL search_path TO ny_rehearsal');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function initialize(config: GameConfig) {
  await initializeGame(config);
  const settings = await pool.query('SELECT invite FROM public.studio_settings');
  practicePath = '/practice-' + settings.rows[0].invite;
  await rehearsal.run(true,()=>initializeGame(config));
}

async function initializeGame(config: GameConfig) {
  await transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(7200101)');
    if (rehearsal.getStore()) await client.query('CREATE SCHEMA IF NOT EXISTS ny_rehearsal');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
    const installed = await client.query('SELECT version FROM schema_migrations WHERE version=1');
    if (!installed.rowCount) {
      const migration = readFileSync(new URL('../migrations/001-foundation.sql', import.meta.url), 'utf8');
      await client.query(migration);
      for (const [position, stop] of config.route.entries()) {
        await client.query('INSERT INTO route_stops VALUES ($1,$2)', [stop.id, position]);
      }
      for (const team of config.teams) await client.query('INSERT INTO accounts(team) VALUES ($1)', [team.id]);
      await client.query('INSERT INTO game(id,stop_id) VALUES (1,$1)', [config.route[0].id]);
      await client.query('INSERT INTO schema_migrations VALUES (1)');
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=2')).rowCount) {
      await client.query(readFileSync(new URL('../migrations/002-journey.sql', import.meta.url), 'utf8'));
      await client.query('INSERT INTO schema_migrations VALUES (2)');
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=3')).rowCount) {
      await client.query(readFileSync(new URL('../migrations/003-director.sql', import.meta.url), 'utf8'));
      await client.query('INSERT INTO schema_migrations VALUES (3)');
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=4')).rowCount) {
      await client.query(readFileSync(new URL('../migrations/004-journal.sql', import.meta.url), 'utf8'));
      await client.query('INSERT INTO schema_migrations VALUES (4)');
    }
    if (!(await client.query('SELECT version FROM schema_migrations WHERE version=5')).rowCount) {
      await client.query(readFileSync(new URL('../migrations/005-studio.sql',import.meta.url),'utf8'));
      if (rehearsal.getStore()) {
        await client.query('ALTER TABLE operations DROP CONSTRAINT operations_actor_fkey, ADD FOREIGN KEY (actor) REFERENCES public.admins(login)');
        await client.query('UPDATE game SET content_overrides=live.content_overrides, plans=live.plans FROM public.game live');
      }
      await client.query('INSERT INTO schema_migrations VALUES (5)');
    }
    const journey = config.route.map(s => s.id).join(',');
    if (journey === 'start,town,town-2,town-3,town-4,home') {
      const {rows: [route]} = await client.query("SELECT string_agg(id, ',' ORDER BY position) AS ids FROM route_stops");
      if (route.ids === 'start,town,home') {
        // Keep the existing stop IDs, even for games that already reached the finish.
        await client.query("UPDATE route_stops SET position=5 WHERE id='home'");
        await client.query("INSERT INTO route_stops(id,position) VALUES ('town-2',2),('town-3',3),('town-4',4)");
        await client.query('UPDATE game SET version=version+1');
      }
    }
    const stops = await client.query('SELECT id FROM route_stops ORDER BY position');
    const teams = await client.query('SELECT team FROM accounts ORDER BY team');
    if (JSON.stringify(stops.rows.map(row => row.id)) !== JSON.stringify(config.route.map(s => s.id)) ||
        JSON.stringify(teams.rows.map(row => row.team)) !== JSON.stringify(config.teams.map(t => t.id).sort())) {
      throw new Error('Маршрут или команды изменились. Для нового сценария укажите отдельную базу или примените миграцию.');
    }
    for (const row of (await client.query('SELECT item, zone, slot, team FROM purchases')).rows) {
      const item = config.items.find(i => i.id === row.item);
      if (item?.zone !== row.zone || item?.slot !== row.slot || config.zones.find(z => z.id === row.zone)?.team !== row.team)
        throw new Error('Конфигурация изменила размещение купленного предмета: ' + row.item);
    }
  });
}
