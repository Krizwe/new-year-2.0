import type { PoolClient } from 'pg';
import { gameQuery, practicePath, rehearsal } from './db.ts';
import { gameContent } from './content.ts';
import type { GameConfig } from './config.ts';
import { HttpError } from './game.ts';

type Command = Record<string,unknown>;
function requireValid(condition: unknown, message = 'Проверьте параметры команды.'): asserts condition {
  if (!condition) throw new HttpError(400,message);
}
function string(value:unknown, max=500) {
  requireValid(typeof value === 'string' && value.trim().length <= max);
  return value.trim();
}
function integer(value: unknown, min:number, max:number) {
  requireValid(typeof value === 'number' && Number.isSafeInteger(value) && value>=min && value<=max);
  return value;
}
const screens = ['home','map','story','room','catalog','video','hidden'];
export async function presence(data:Command) {
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  requireValid(typeof data.device==='string' && uuid.test(data.device) && typeof data.screen==='string' && screens.includes(data.screen));
  await gameQuery(`WITH expired AS (DELETE FROM audience WHERE seen<now()-interval '10 minutes')
    INSERT INTO audience(device,screen) VALUES ($1,$2)
    ON CONFLICT(device) DO UPDATE SET screen=excluded.screen,seen=now()`,[data.device,data.screen]);
  if (typeof data.card==='string' && uuid.test(data.card))
    await gameQuery(`INSERT INTO deliveries(card,device,dismissed)
      SELECT $1,$2,$3 FROM game WHERE studio->'card'->>'id'=$4
      ON CONFLICT(card,device) DO UPDATE SET dismissed=deliveries.dismissed OR excluded.dismissed`,
      [data.card,data.device,data.dismissed===true,data.card]);
}

export async function readStudio(config:GameConfig,base:string) {
  const {rows:[g]}=await gameQuery(`SELECT plans,studio,content_overrides,version,stop_id,travel_to,video_open,call_open,tree_received,
    (SELECT count(*) FROM purchases) AS decor,(SELECT sum(balance) FROM accounts) AS funds,
    (SELECT jsonb_agg(jsonb_build_object('id',id::text,'actor',actor,'at',created_at,'label',label,
      'count',jsonb_array_length(snapshot->'operations')) ORDER BY id DESC) FROM checkpoints) AS saves,
    (SELECT jsonb_object_agg(name,n) FROM (
      SELECT CASE WHEN seen < now()-interval '25 seconds' THEN 'lost' ELSE screen END name, count(*) n
      FROM audience WHERE seen > now()-interval '5 minutes' GROUP BY 1
    ) groups_by_screen) AS counts,
    (SELECT jsonb_build_object('sent',count(*),'closed',count(*) FILTER(WHERE dismissed))
      FROM deliveries WHERE card::text=studio->'card'->>'id') AS delivery,
    (SELECT count(*) FROM public.admins) AS admins
    FROM game WHERE id=1`);
  const content=gameContent(config,g.content_overrides);
  const realLink=(url:string)=>url.startsWith('https://') && !/^(.*\.)?example\.(org|com|net)$/.test(new URL(url).hostname);
  const checks:(string|boolean)[][]=[
    ['Игра на старте',g.studio.started==null],
    ['Для звонка задан адрес HTTPS без заглушки',realLink(content.finale.call),'finale.call'],
    ['Вместо тестового ролика выбран другой файл',config.finale.video!=='prototype.webm'],
    ['Для второго ведущего есть отдельный вход',Number(g.admins)>1],
    ...content.route.filter(s=>s.task).flatMap(s=>[
      [s.name+' · задание отредактировано',!!(g.content_overrides['route.'+s.id+'.task'] && s.task?.text!==config.route.find(r=>r.id===s.id)?.task?.text),'route.'+s.id+'.task'],
      ...(s.task?.url ? [[s.name+' · ссылка без заглушки',realLink(s.task.url),'route.'+s.id+'.url']]:[])
    ])
  ];

  checks.push(['Балансы и декор сброшены',!Number(g.decor) && !Number(g.funds) && !g.tree_received]);
  checks[0][1]=checks[0][1] && g.stop_id===config.route[0].id && !g.travel_to;
  checks.push(['Финал закрыт',!g.video_open && !g.call_open]);
  return {version:Number(g.version),plans:g.plans,checks,counts:g.counts??{},delivery:g.delivery,
    saves:g.saves??[],practice:base+practicePath+'/',live:base+'/',rehearsal:!!rehearsal.getStore()};
}

export async function archiveJournal(id:string) {
  requireValid(/^[1-9]\d{0,17}$/.test(id));
  const result=await gameQuery(`SELECT o.created_at,o.actor,o.command,o.result FROM checkpoints c
    JOIN operations o ON o.id=ANY(ARRAY(SELECT jsonb_array_elements_text(c.snapshot->'operations')::bigint))
    WHERE c.id=$1 ORDER BY o.id DESC`,[id]);
  return result.rows;
}

async function checkpoint(client:PoolClient,actor:string,label:string) {
  await client.query(`INSERT INTO checkpoints(actor,label,snapshot)
    SELECT $1,$2,jsonb_build_object('game',to_jsonb(g),'at',clock_timestamp(),
      'accounts',(SELECT jsonb_agg(a) FROM accounts a),
      'purchases',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('operation_id',p.operation_id::text)) FROM purchases p),'[]'),
      'operations',coalesce((SELECT jsonb_agg(id::text) FROM operations WHERE visible),'[]'))
    FROM game g WHERE id=1`,[actor,label]);
}

async function restart(client:PoolClient,config:GameConfig,cmd:Command,actor:string) {
  const restore=cmd.type==='restore';
  requireValid(cmd.confirmation===(restore?'ВОССТАНОВИТЬ':'ПЕРЕЗАПУСК'),'Введите слово подтверждения.');
  await checkpoint(client,actor,restore?'Перед восстановлением':'Архив завершённой игры');
  await client.query('UPDATE operations SET visible=false WHERE visible');
  await client.query('DELETE FROM purchases');
  await client.query('UPDATE accounts SET balance=0');
  if (!restore) {
    await client.query(`UPDATE game SET generation=generation+1,stop_id=$1,tree_received=false,
      video_open=false,call_open=false,travel_to=NULL,travel_started_at=NULL,travel_arrives_at=NULL,
      paused_at=NULL,plans=coalesce((SELECT jsonb_object_agg(key,value-'done') FROM jsonb_each(plans)),'{}'),
      studio=jsonb_strip_nulls(jsonb_build_object('shop',false,'pauseText',studio->'pauseText')) WHERE id=1`,[config.route[0].id]);
    return;
  }
  requireValid(typeof cmd.id==='string' && /^[1-9]\d{0,17}$/.test(cmd.id));
  const {rows:[record]}=await client.query('SELECT snapshot FROM checkpoints WHERE id=$1',[cmd.id]);
  requireValid(record,'Сохранение не найдено.');
  const {game,accounts,purchases,operations,at}=record.snapshot;
  requireValid(accounts.length===config.teams.length && accounts.every(a=>config.teams.some(t=>t.id===a.team)) &&
    purchases.every(p=>config.items.some(i=>i.id===p.item && i.slot===p.slot && i.zone===p.zone)),
    'Каталог или команды изменились. Снимок несовместим.');
  await client.query('UPDATE operations SET visible=true WHERE id=ANY($1::bigint[])',[operations]);
  for (const a of accounts) await client.query('UPDATE accounts SET balance=$2 WHERE team=$1',[a.team,a.balance]);
  for (const p of purchases) await client.query('INSERT INTO purchases(item,zone,slot,team,price,operation_id) VALUES($1,$2,$3,$4,$5,$6)',
    [p.item,p.zone,p.slot,p.team,p.price,p.operation_id]);
  const studio=game.studio;
  const delta=Date.now()-Date.parse(game.paused_at??at);
  if (studio.started) studio.started+=delta;
  if (studio.timer?.until) studio.timer.until+=delta;
  delete studio.card;
  delete studio.effect;
  await client.query(`UPDATE game SET generation=generation+1,stop_id=$1,tree_received=$2,video_open=$3,
    call_open=$4,travel_to=$5,travel_started_at=$6,travel_arrives_at=$7,content_overrides=$8,plans=$9,
    studio=$10,paused_at=CASE WHEN $11 THEN clock_timestamp() END WHERE id=1`,
    [game.stop_id,game.tree_received,game.video_open,game.call_open,game.travel_to,
     game.travel_started_at && new Date(Date.parse(game.travel_started_at)+delta),
     game.travel_arrives_at && new Date(Date.parse(game.travel_arrives_at)+delta),
     game.content_overrides,game.plans,studio,!!game.paused_at]);
}

export async function direct(client:PoolClient, config:GameConfig, game:any, actor:string, cmd:Command) {
  const studio=game.studio;
  const content=gameContent(config,game.content_overrides);
  const current=config.route.findIndex(s=>s.id===game.stop_id);
  const station=content.route[current].name;
  const now=Date.now();
  const frozen=game.paused_at?.getTime();
  const stale=()=>{throw new HttpError(409,'Игра изменилась. Проверьте состояние и повторите действие.');};
  if ((cmd.generation??0)!==game.generation) stale();
  if (game.travel_to && game.travel_arrives_at.getTime()<=now && !frozen) stale();
  if (frozen && ['buy','advance','finishTravel','depart','timer','openCall','openVideo','back','effect'].includes(String(cmd.type)))
    throw new HttpError(409,'Сначала снимите игру с паузы.');
  if (cmd.type==='buy' && !studio.shop) throw new HttpError(409,'Магазин закрыт.');
  if (['credit','buy','refundPurchase','correctCredit','editText','openVideo','openCall'].includes(String(cmd.type))) return false;
  if (cmd.version!==Number(game.version)) stale();
  switch(cmd.type) {
    case 'resetGame': case 'restore':
      await restart(client,config,cmd,actor);
      return true;
    case 'checkpoint':
      await checkpoint(client,actor,string(cmd.label,80)||station);
      return true;
    case 'advance': case 'depart': case 'finishTravel':
      if (cmd.type!=='finishTravel') {
        await checkpoint(client,actor,'Перед выездом · '+station);
        studio.started??=now;
        delete studio.timer;
      }
      break;
    case 'back': {
      const index=integer(cmd.index,0,current-(game.travel_to?0:1));
      await checkpoint(client,actor,'Перед возвратом · '+station);
      await client.query(`UPDATE game SET stop_id=$1,travel_to=NULL,travel_started_at=NULL,travel_arrives_at=NULL,
        video_open=false,call_open=false WHERE id=1`,[config.route[index].id]);
      delete studio.timer;
      delete studio.card;
      break;
    }
    case 'pause':
      if (frozen) stale();
      studio.pauseText=string(cmd.text)||'Небольшая остановка. Скоро продолжим!';
      await client.query('UPDATE game SET paused_at=$1',[new Date(now)]);
      break;
    case 'resume': {
      if (!frozen) stale();
      const delta=now-frozen;
      if (studio.timer?.until) studio.timer.until+=delta;
      if (studio.started) studio.started+=delta;
      await client.query(`UPDATE game SET paused_at=NULL, travel_started_at=travel_started_at+$1*interval '1 millisecond',
        travel_arrives_at=travel_arrives_at+$1*interval '1 millisecond'`,[delta]);
      break;
    }
    case 'pauseText': studio.pauseText=string(cmd.text)||'Скоро продолжим!'; break;
    case 'closeVideo': await client.query('UPDATE game SET video_open=false'); break;
    case 'closeCall': await client.query('UPDATE game SET call_open=false'); break;
    case 'timer': {
      const t=studio.timer;
      const left=Math.max(0,t?.left??((t?.until??now)-now));
      if (cmd.action==='start') {
        requireValid(!left,'Сначала завершите текущий конкурс.');
        studio.started??=now;
        studio.timer={until:now+integer(cmd.seconds,1,7200)*1000};
      } else if (cmd.action==='end') delete studio.timer;
      else if (cmd.action==='hold' && t?.until && left) studio.timer={left};
      else if (cmd.action==='continue' && t?.left) studio.timer={until:now+left};
      else if (cmd.action==='add' && t && left<7200000) studio.timer=t.left?{left:left+60000}:{until:now+left+60000};
      else stale();
      break;
    }
    case 'shop': case 'music':
      requireValid(typeof cmd.open==='boolean');
      studio[cmd.type]=cmd.open;
      break;
    case 'effect': studio.effect={id:crypto.randomUUID(),at:now}; break;
    case 'message': {
      const text=string(cmd.text);
      requireValid(text && ['','map','room','home'].includes(String(cmd.target)),'Введите текст открытки.');
      studio.card={text,target:cmd.target,id:crypto.randomUUID()};
      break;
    }
    case 'withdraw': delete studio.card; break;
    case 'plan': {
      const stop=config.route.find(s=>s.id===cmd.stop);
      requireValid(stop && Array.isArray(cmd.done) && cmd.done.length===5 && cmd.done.every(v=>typeof v==='boolean'));
      const plan={minutes:integer(cmd.minutes,1,180),reward:integer(cmd.reward,0,1000000),
        speech:string(cmd.speech,1600),rules:string(cmd.rules,1600),done:cmd.done};
      await client.query('UPDATE game SET plans=plans||jsonb_build_object($1::text,$2::jsonb)',[stop.id,plan]);
      return true;
    }
    default: return false;
  }
  await client.query('UPDATE game SET studio=$1',[studio]);
  return !['advance','depart','finishTravel'].includes(String(cmd.type));
}
