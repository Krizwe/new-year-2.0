import { direct } from './studio.ts';
import { gameQuery,rehearsal, transaction } from './db.ts';
import type { GameConfig } from './config.ts';
import { contentFields, gameContent, interfaceTexts } from './content.ts';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function reject(message: string): never { throw new HttpError(409, message); }
function operationId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

function correctionReason(value: unknown) {
  if (value !== undefined && (typeof value !== 'string' || value.length > 500))
    throw new HttpError(400,'Причина должна содержать не более 500 символов.');
  return typeof value === 'string' ? value.trim() : '';
}


export async function settleTravel() {
  await gameQuery(`UPDATE game SET stop_id=travel_to, travel_to=NULL, travel_started_at=NULL,
    travel_arrives_at=NULL, version=version+1 WHERE id=1 AND paused_at IS NULL AND travel_arrives_at<=clock_timestamp()`);
}

export async function readContent(config: GameConfig) {
  const {rows:[game]} = await gameQuery('SELECT content_overrides FROM game WHERE id=1');
  return contentFields(config,game.content_overrides);
}

export async function readState(config: GameConfig, basePath = '') {
  await settleTravel();
  const {rows: [game]} = await gameQuery(
    'SELECT stop_id,version,studio,paused_at,generation,tree_received,video_open,call_open,travel_to,travel_started_at,travel_arrives_at,content_overrides,' +
    '(SELECT jsonb_object_agg(team,balance) FROM accounts) AS balances,' +
    "ARRAY(SELECT item FROM purchases ORDER BY item) AS purchased FROM game WHERE id=1"
  );
  const content = gameContent(config,game.content_overrides);
  const current = config.route.findIndex(s => s.id === game.stop_id);
  return {
    title: content.title, version: Number(game.version), current, images: config.images,
    treeReceived: game.tree_received, generation:game.generation,
    studio:{...game.studio,paused:game.paused_at?.getTime()??null,rehearsal:!!rehearsal.getStore()},
    travel: game.travel_to ? {
      to: config.route.findIndex(s => s.id === game.travel_to),
      startedAt: game.travel_started_at.getTime(),
      arrivesAt: game.travel_arrives_at.getTime(),
      serverNow: Date.now()
    } : null,
    texts: interfaceTexts(game.content_overrides),
    route: content.route.map(({id,name,x,y,via,portrait,speaker,dialogue,task}, i) => ({
      id,name,x,y,via,...(i <= current ? {portrait,speaker,dialogue,task:task && {text:task.text,url:task.url}} : {})
    })),
    teams: content.teams.map(team => ({...team, balance: game.balances[team.id]})),
    zones: content.zones, items: content.items, purchased: game.purchased,
    finale: {
      ...(game.video_open ? {video: basePath + '/api/finale/video'} : {}),
      ...(game.call_open ? {call: content.finale.call} : {}),
    }
  };
}

export async function visitStart(config: GameConfig,generation:unknown=0) {
  await gameQuery('UPDATE game SET tree_received=true, version=version+1 WHERE id=1 AND stop_id=$1 AND NOT tree_received AND paused_at IS NULL AND generation=$2',
    [config.route[0].id,Number.isSafeInteger(generation)?generation:-1]);
}

export async function applyCommand(config: GameConfig, actor: string, key: unknown, cmd: Record<string,unknown>) {
  if (typeof key !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key))
    throw new HttpError(400, 'Нужен идентификатор операции.');
  await settleTravel();
  await transaction(async client => {
    const {rows: [game]} = await client.query('SELECT * FROM game WHERE id=1 FOR UPDATE');
    const previous = await client.query('SELECT command=$3::jsonb AS same FROM operations WHERE actor=$1 AND request_id=$2',
      [actor, key, JSON.stringify(cmd)]);
    if (previous.rowCount) {
      if (!previous.rows[0].same) reject('Этот идентификатор уже использован для другой команды.');
      return;
    }
    const current = config.route.findIndex(stop => stop.id === game.stop_id);
    const content = gameContent(config,game.content_overrides);
    let related: string | null = null;
    let receipt: Record<string,unknown> = {};
    let purchasedItem: string | undefined;
    function teamName(team: string) { return content.teams.find(entry=>entry.id===team)?.name ?? team; }
    function itemName(item: string) { return content.items.find(entry=>entry.id===item)?.name ?? item; }
    if (!await direct(client,config,game,actor,cmd)) switch (cmd.type) {
      case 'depart': {
        if (cmd.version !== Number(game.version)) reject('Состояние изменилось. Проверьте текущую остановку.');
        if (game.travel_to) reject('Автобус уже в пути.');
        const next = config.route[current + 1];
        if (!next) reject('Маршрут уже завершён.');
        if (typeof cmd.seconds !== 'number' || !Number.isSafeInteger(cmd.seconds) || cmd.seconds < 1 || cmd.seconds > 3600)
          throw new HttpError(400,'Укажите длительность от 1 секунды до 60 минут.');
        await client.query(`UPDATE game SET travel_to=$1,
          travel_started_at=clock_timestamp()+interval '1 second',
          travel_arrives_at=clock_timestamp()+interval '1 second'+$2*interval '1 second',
          tree_received=true WHERE id=1`, [next.id,cmd.seconds]);
        receipt = {from:content.route[current].name,to:content.route[current+1].name,duration:cmd.seconds};
        break;
      }
      case 'finishTravel': {
        if (cmd.version !== Number(game.version) || !game.travel_to) reject('Автобус уже прибыл. Обновите маршрут.');
        await client.query(`UPDATE game SET stop_id=travel_to,travel_to=NULL,travel_started_at=NULL,
          travel_arrives_at=NULL WHERE id=1`);
        receipt = {from:content.route[current].name,to:content.route[current+1].name};
        break;
      }
      case 'editText': {
        const field = contentFields(config,game.content_overrides).find(entry => entry.id === cmd.field);
        if (!field || typeof cmd.value !== 'string' || cmd.value.length > 3000 ||
            (!field.url && !cmd.value.trim())) throw new HttpError(400,'Выберите поле и введите текст длиной до 3000 символов.');
        if (cmd.previous !== field.value) reject('Этот текст уже изменился. Обновите редактор.');
        if (field.url && ((field.id === 'finale.call' || cmd.value) &&
            (!URL.canParse(cmd.value) || !['http:','https:'].includes(new URL(cmd.value).protocol))))
          throw new HttpError(400,'Укажите ссылку, начинающуюся с http:// или https://.');
        if (field.id.startsWith('category.') && contentFields(config,game.content_overrides)
          .some(other => other.id !== field.id && other.id.startsWith('category.') && other.group === field.group && other.value === cmd.value))
          throw new HttpError(400,'Категория с таким названием уже есть в этой зоне.');
        await client.query('UPDATE game SET content_overrides=content_overrides || jsonb_build_object($1::text,$2::text) WHERE id=1',
          [field.id,cmd.value]);
        break;
      }
      case 'advance': {
        if (game.travel_to) reject('Сначала завершите текущий переезд.');
        if (cmd.version !== Number(game.version)) reject('Состояние изменилось. Проверьте текущую остановку.');
        const next = config.route[current + 1];
        if (!next) reject('Маршрут уже завершён.');
        await client.query('UPDATE game SET stop_id=$1, tree_received=true WHERE id=1', [next.id]);
        receipt = {from:content.route[current].name,to:content.route[current+1].name};
        break;
      }
      case 'credit': {
        if (!config.teams.some(team => team.id === cmd.team) || typeof cmd.amount !== 'number' ||
            !Number.isSafeInteger(cmd.amount) || cmd.amount <= 0 || cmd.amount > 2147483647)
          throw new HttpError(400, 'Выберите команду и положительное целое количество снежинок.');
        const result = await client.query('UPDATE accounts SET balance=balance+$1 WHERE team=$2 AND balance<=2147483647-$1 RETURNING balance',
          [cmd.amount, cmd.team]);
        if (!result.rowCount) reject('Сумма превышает допустимый баланс.');
        const balance = Number(result.rows[0].balance);
        receipt = {team:cmd.team,teamName:teamName(String(cmd.team)),delta:cmd.amount,
          beforeBalance:balance-cmd.amount,afterBalance:balance};
        break;
      }
      case 'buy': {
        const item = config.items.find(i => i.id === cmd.item);
        const zone = config.zones.find(z => z.id === item?.zone);
        if (!item || !zone || zone.team !== cmd.team) throw new HttpError(400, 'Предмет не относится к зоне команды.');
        if (item.zone === 'tree' && !game.tree_received) reject('Сначала заберите ёлку на старте.');
        if (item.requires?.length) {
          const installed = await client.query('SELECT item FROM purchases WHERE item=ANY($1::text[])',[item.requires]);
          const missing = item.requires.filter(id=>!installed.rows.some(row=>row.item===id));
          if (missing.length) reject('Сначала приобретите: '+missing.map(itemName).join(', ')+'.');
        }
        const occupied = await client.query('SELECT 1 FROM purchases WHERE zone=$1 AND slot=$2', [zone.id, item.slot]);
        if (occupied.rowCount) reject('Место уже занято.');
        const debit = await client.query('UPDATE accounts SET balance=balance-$1 WHERE team=$2 AND balance >= $1 RETURNING balance',
          [item.price, zone.team]);
        if (!debit.rowCount) reject('Недостаточно снежинок.');
        await client.query('INSERT INTO purchases(item,zone,slot,team,price) VALUES ($1,$2,$3,$4,$5)',
          [item.id, zone.id, item.slot, zone.team, item.price]);
        purchasedItem = item.id;
        const balance = Number(debit.rows[0].balance);
        receipt = {team:zone.team,teamName:teamName(zone.team),item:item.id,itemName:itemName(item.id),
          price:item.price,delta:-item.price,beforeBalance:balance+item.price,afterBalance:balance};
        break;
      }
      case 'refundPurchase': {
        if (typeof cmd.item !== 'string' || (cmd.operationId !== null && !operationId(cmd.operationId)))
          throw new HttpError(400,'Выберите покупку из журнала.');
        const reason = correctionReason(cmd.reason);
        const {rows:[purchase]} = await client.query('SELECT * FROM purchases WHERE item=$1 FOR UPDATE',[cmd.item]);
        if (!purchase || purchase.operation_id !== cmd.operationId) reject('Эта покупка уже отменена или была оформлена заново.');
        const relatedItems = config.items.filter(item=>item.requires?.includes(purchase.item));
        if (relatedItems.length) {
          const {rows} = await client.query('SELECT item FROM purchases WHERE item=ANY($1::text[])',[relatedItems.map(item=>item.id)]);
          if (rows.length) reject('Сначала отмените связанные покупки: '+rows.map(row=>itemName(row.item)).join(', ')+'.');
        }
        const restored = await client.query('UPDATE accounts SET balance=balance+$1 WHERE team=$2 AND balance<=2147483647-$1 RETURNING balance',
          [purchase.price,purchase.team]);
        if (!restored.rowCount) reject('Возврат превышает допустимый баланс команды.');
        await client.query('DELETE FROM purchases WHERE item=$1',[purchase.item]);
        const balance = Number(restored.rows[0].balance);
        related = purchase.operation_id;
        receipt = {team:purchase.team,teamName:teamName(purchase.team),item:purchase.item,itemName:itemName(purchase.item),
          price:purchase.price,delta:purchase.price,beforeBalance:balance-purchase.price,afterBalance:balance,reason};
        break;
      }
      case 'correctCredit': {
        if (!operationId(cmd.operationId) || typeof cmd.amount !== 'number' || !Number.isSafeInteger(cmd.amount) ||
            cmd.amount < 0 || cmd.amount > 2147483647 || typeof cmd.expectedAmount !== 'number' ||
            !Number.isSafeInteger(cmd.expectedAmount) || cmd.expectedAmount < 0 || cmd.expectedAmount > 2147483647)
          throw new HttpError(400,'Выберите начисление и укажите целую сумму от 0 до 2147483647.');
        const reason = correctionReason(cmd.reason);
        const {rows:[original]} = await client.query(`SELECT o.command,
          (o.command->>'amount')::bigint + COALESCE((
            SELECT SUM((c.result->>'delta')::bigint) FROM operations c
            WHERE c.visible AND c.related_operation_id=o.id AND c.command->>'type'='correctCredit'
          ),0) AS effective
          FROM operations o WHERE o.visible AND o.id=$1 AND o.command->>'type'='credit'`,[cmd.operationId]);
        if (!original) throw new HttpError(400,'Исходное начисление не найдено.');
        const effective = Number(original.effective);
        if (effective !== cmd.expectedAmount) reject('Начисление уже скорректировано. Проверьте новую сумму.');
        const delta = cmd.amount-effective;
        if (delta === 0) reject('Укажите сумму, отличающуюся от текущего начисления.');
        const team = original.command.team;
        const {rows:[account]} = await client.query('SELECT balance FROM accounts WHERE team=$1',[team]);
        const before = Number(account.balance);
        if (before + delta < 0) {
          const {rows:installed} = await client.query('SELECT item,price FROM purchases WHERE team=$1 ORDER BY price DESC,item',[team]);
          const examples = installed.slice(0,5).map(row=>itemName(row.item)+' ('+row.price+' ❄)').join(', ');
          const rest = installed.length > 5 ? ', ещё '+(installed.length-5) : '';
          reject('Недостаточно '+(-(before+delta))+' ❄ для уменьшения начисления.'+
            (examples ? ' Сначала отмените необходимые покупки команды: '+examples+rest+'.' : ''));
        }
        if (before + delta > 2147483647) reject('Сумма превышает допустимый баланс.');
        const updated = await client.query(`UPDATE accounts SET balance=(balance::bigint+$1::bigint)::int
          WHERE team=$2 AND balance::bigint+$1::bigint BETWEEN 0 AND 2147483647 RETURNING balance`,[delta,team]);
        if (!updated.rowCount) reject('Баланс команды изменился. Повторите проверку.');
        related = cmd.operationId;
        receipt = {team,teamName:teamName(team),delta,previousAmount:effective,correctedAmount:cmd.amount,
          beforeBalance:before,afterBalance:Number(updated.rows[0].balance),reason};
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
    const {rows:[logged]} = await client.query(
      'INSERT INTO operations(actor,request_id,command,related_operation_id,result) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [actor,key,JSON.stringify(cmd),related,JSON.stringify(receipt)]);
    if (purchasedItem) await client.query('UPDATE purchases SET operation_id=$1 WHERE item=$2',[logged.id,purchasedItem]);
    await client.query('UPDATE game SET version=version+1 WHERE id=1');
  });
}
