import { pool, transaction } from './db.ts';
import type { GameConfig } from './config.ts';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function reject(message: string): never { throw new HttpError(409, message); }

export async function readState(config: GameConfig) {
  const {rows: [game]} = await pool.query(
    'SELECT stop_id,version,tree_received,video_open,call_open,' +
    '(SELECT jsonb_object_agg(team,balance) FROM accounts) AS balances,' +
    "ARRAY(SELECT item FROM purchases ORDER BY item) AS purchased FROM game WHERE id=1"
  );
  const current = config.route.findIndex(s => s.id === game.stop_id);
  return {
    title: config.title, version: Number(game.version), current, images: config.images,
    treeReceived: game.tree_received,
    route: config.route.map(({id,name,x,y,via,portrait,dialogue,task}, i) => ({
      id,name,x,y,via,...(i <= current ? {portrait,dialogue,task:task && {text:task.text,url:task.url}} : {})
    })),
    teams: config.teams.map(team => ({...team, balance: game.balances[team.id]})),
    zones: config.zones, items: config.items, purchased: game.purchased,
    finale: {
      ...(game.video_open ? {video: '/api/finale/video'} : {}),
      ...(game.call_open ? {call: config.finale.call} : {}),
    }
  };
}

export async function visitStart(config: GameConfig) {
  await pool.query('UPDATE game SET tree_received=true, version=version+1 WHERE id=1 AND stop_id=$1 AND NOT tree_received',
    [config.route[0].id]);
}

export async function applyCommand(config: GameConfig, actor: string, key: unknown, cmd: Record<string,unknown>) {
  if (typeof key !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key))
    throw new HttpError(400, 'Нужен идентификатор операции.');
  await transaction(async client => {
    const {rows: [game]} = await client.query('SELECT * FROM game WHERE id=1 FOR UPDATE');
    const previous = await client.query('SELECT command=$3::jsonb AS same FROM operations WHERE actor=$1 AND request_id=$2',
      [actor, key, JSON.stringify(cmd)]);
    if (previous.rowCount) {
      if (!previous.rows[0].same) reject('Этот идентификатор уже использован для другой команды.');
      return;
    }
    const current = config.route.findIndex(stop => stop.id === game.stop_id);
    switch (cmd.type) {
      case 'advance': {
        if (cmd.version !== Number(game.version)) reject('Состояние изменилось. Проверьте текущую остановку.');
        const next = config.route[current + 1];
        if (!next) reject('Маршрут уже завершён.');
        await client.query('UPDATE game SET stop_id=$1, tree_received=true WHERE id=1', [next.id]);
        break;
      }
      case 'credit': {
        if (!config.teams.some(team => team.id === cmd.team) || typeof cmd.amount !== 'number' ||
            !Number.isSafeInteger(cmd.amount) || cmd.amount <= 0 || cmd.amount > 2147483647)
          throw new HttpError(400, 'Выберите команду и положительное целое количество снежинок.');
        const result = await client.query('UPDATE accounts SET balance=balance+$1 WHERE team=$2 AND balance<=2147483647-$1',
          [cmd.amount, cmd.team]);
        if (!result.rowCount) reject('Сумма превышает допустимый баланс.');
        break;
      }
      case 'buy': {
        const item = config.items.find(i => i.id === cmd.item);
        const zone = config.zones.find(z => z.id === item?.zone);
        if (!item || !zone || zone.team !== cmd.team) throw new HttpError(400, 'Предмет не относится к зоне команды.');
        if (item.zone === 'tree' && !game.tree_received) reject('Сначала заберите ёлку на старте.');
        const occupied = await client.query('SELECT 1 FROM purchases WHERE zone=$1 AND slot=$2', [zone.id, item.slot]);
        if (occupied.rowCount) reject('Место уже занято.');
        const debit = await client.query('UPDATE accounts SET balance=balance-$1 WHERE team=$2 AND balance >= $1',
          [item.price, zone.team]);
        if (!debit.rowCount) reject('Недостаточно снежинок.');
        await client.query('INSERT INTO purchases(item,zone,slot,team,price) VALUES ($1,$2,$3,$4,$5)',
          [item.id, zone.id, item.slot, zone.team, item.price]);
        break;
      }
      case 'openVideo':
      case 'openCall': {
        if (current !== config.route.length - 1) reject('Команда доступна на финальной остановке.');
        const video = cmd.type === 'openVideo';
        if (video ? game.video_open : game.call_open) reject('Уже открыто.');
        await client.query(video ? 'UPDATE game SET video_open=true WHERE id=1' : 'UPDATE game SET call_open=true WHERE id=1');
        break;
      }
      default: throw new HttpError(400, 'Неизвестная команда.');
    }
    await client.query('INSERT INTO operations(actor,request_id,command) VALUES ($1,$2,$3)', [actor, key, JSON.stringify(cmd)]);
    await client.query('UPDATE game SET version=version+1 WHERE id=1');
  });
}
