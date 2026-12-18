import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { loadConfig } from '../src/config.ts';

test('Журнал: миграция, возвраты, корректировки и зависимости', {timeout:90000}, async () => {
  const maintenance = new pg.Client();
  await maintenance.connect();
  const database = 'ny_journal_'+randomUUID().replaceAll('-','');
  const previous = process.env.PGDATABASE;
  let pool, server, prefixedServer, browser, created = false;
  try {
    await maintenance.query('CREATE DATABASE '+database);
    created = true;
    process.env.PGDATABASE = database;
    const db = await import('../src/db.ts');
    pool = db.pool;
    const {addAdmin} = await import('../src/auth.ts');
    const {createApp} = await import('../src/app.ts');
    const config = loadConfig();
    config.items.find(item=>item.id==='fruit-2')!.requires=['mandarins'];

    // Simulate records created by the previous version, including a historical price of 3.
    await pool.query('CREATE TABLE schema_migrations (version integer PRIMARY KEY)');
    for (const [index,file] of ['001-foundation.sql','002-journey.sql','003-director.sql'].entries()) {
      await pool.query(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
      await pool.query('INSERT INTO schema_migrations VALUES ($1)',[index+1]);
    }
    for (const [position,stop] of config.route.entries()) await pool.query('INSERT INTO route_stops VALUES ($1,$2)',[stop.id,position]);
    for (const team of config.teams) await pool.query('INSERT INTO accounts(team) VALUES ($1)',[team.id]);
    await pool.query("INSERT INTO game(id,stop_id,tree_received) VALUES (1,'start',true)");
    const first = {login:'audit1',password:await addAdmin('audit1')};
    const second = {login:'audit2',password:await addAdmin('audit2')};
    const creditId = (await pool.query('INSERT INTO operations(actor,request_id,command) VALUES ($1,$2,$3) RETURNING id',
      [first.login,randomUUID(),{type:'credit',team:'table',amount:50}])).rows[0].id;
    const purchaseId = (await pool.query('INSERT INTO operations(actor,request_id,command) VALUES ($1,$2,$3) RETURNING id',
      [first.login,randomUUID(),{type:'buy',team:'table',item:'mandarins'}])).rows[0].id;
    await pool.query("INSERT INTO purchases(item,zone,slot,team,price) VALUES ('mandarins','table','fruit','table',3)");
    await pool.query("UPDATE accounts SET balance=47 WHERE team='table'");
    await db.initialize(config);
    assert.equal((await pool.query("SELECT operation_id FROM purchases WHERE item='mandarins'")).rows[0].operation_id,purchaseId);

    server=createApp(config);
    server.listen(0,'127.0.0.1'); await once(server,'listening');
    const baseURL='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
    const guest=await browser.newContext({baseURL});
    const admins=await Promise.all([browser.newContext({baseURL}),browser.newContext({baseURL})]);
    const page=await admins[0].newPage();
    const spectator=await guest.newPage();
    const errors: string[]=[];
    for (const p of [page,spectator]) p.on('pageerror',error=>errors.push(error.message));
    for (const [i,credentials] of [first,second].entries())
      assert.equal((await admins[i].request.post('/api/login',{data:credentials})).status(),200);
    const send=(i,command,requestId=randomUUID())=>admins[i].request.post('/api/admin/command',{data:{...command,requestId}});
    const state=async()=>await (await guest.request.get('/api/state')).json();
    const journal=async()=>await (await admins[0].request.get('/api/admin/journal')).json();
    const balance=async()=> (await state()).teams.find(team=>team.id==='table').balance;
    assert.equal((await guest.request.get('/api/admin/journal')).status(),401);
    let entries=await journal();
    assert.equal(entries.activePurchases[0].price,3);
    assert.equal(entries.operations.find(operation=>operation.id===purchaseId).delta,-3);

    // A dependent purchase blocks the return of its prerequisite.
    assert.equal((await send(0,{type:'buy',team:'table',item:'fruit-2'})).status(),200);
    entries=await journal();
    const dependentId=entries.activePurchases.find(purchase=>purchase.item==='fruit-2').operationId;
    assert.deepEqual(entries.activePurchases.find(purchase=>purchase.item==='mandarins').blockedBy.map(p=>p.item),['fruit-2']);
    const parentRefund={type:'refundPurchase',item:'mandarins',operationId:purchaseId};
    const blocked=await send(0,parentRefund);
    assert.equal(blocked.status(),409);
    assert.match((await blocked.json()).error,/связанные покупки/);
    const badCorrection=await send(0,{type:'correctCredit',operationId:creditId,expectedAmount:50,amount:5});
    assert.equal(badCorrection.status(),409);
    assert.match((await badCorrection.json()).error,/Недостаточно/);
    assert.equal(await balance(),37);

    // Concurrent refund and request replay are idempotent.
    const refund={type:'refundPurchase',item:'fruit-2',operationId:dependentId,reason:'Ошибочная покупка'};
    const keys=[randomUUID(),randomUUID()];
    const refunds=await Promise.all([send(0,refund,keys[0]),send(1,refund,keys[1])]);
    assert.deepEqual(refunds.map(response=>response.status()).sort(),[200,409]);
    const winner=refunds.findIndex(response=>response.status()===200);
    assert.equal((await send(winner,refund,keys[winner])).status(),200);
    assert.equal(await balance(),47);
    assert.equal((await send(0,parentRefund)).status(),200);
    assert.equal(await balance(),50); // Historical purchase price was 3, not today's 5.
    assert.equal((await send(1,parentRefund)).status(),409);
    entries=await journal();
    assert.equal(entries.operations.filter(o=>o.command.type==='refundPurchase').length,2);
    assert.ok(entries.operations.filter(o=>o.command.type==='refundPurchase').every(o=>o.actor && o.relatedId && o.createdAt));

    const correct={type:'correctCredit',operationId:creditId,expectedAmount:50,amount:30,reason:'Уточнение результата'};
    const correctionId=randomUUID();
    assert.equal((await send(0,correct,correctionId)).status(),200);
    assert.equal((await send(0,correct,correctionId)).status(),200);
    assert.equal(await balance(),30);
    assert.equal((await send(1,{...correct,amount:40})).status(),409);
    const competing=await Promise.all([send(0,{...correct,expectedAmount:30,amount:20}),send(1,{...correct,expectedAmount:30,amount:25})]);
    assert.deepEqual(competing.map(response=>response.status()).sort(),[200,409]);
    const effective=competing[0].status()===200?20:25;
    assert.equal(await balance(),effective);
    assert.equal((await journal()).operations.find(o=>o.id===creditId).effectiveAmount,effective);

    // Re-purchasing creates a new record; an old refund cannot affect it.
    assert.equal((await send(0,{type:'buy',team:'table',item:'fruit-2'})).status(),409);
    assert.equal((await send(0,{type:'buy',team:'table',item:'mandarins'})).status(),200);
    assert.equal((await send(0,parentRefund)).status(),409);
    const fresh=(await journal()).activePurchases.find(p=>p.item==='mandarins');
    assert.notEqual(fresh.operationId,purchaseId);
    assert.equal(fresh.price,5);

    // The real director UI saves both operations and the participant sees decoration removed.
    await spectator.goto('/#room');
    await spectator.locator('#room-scene [data-item=mandarins]').waitFor();
    await page.goto('/admin');
    await page.getByRole('button',{name:'Журнал операций',exact:true}).click();
    await page.getByRole('button',{name:'К активным покупкам'}).click();
    await page.getByRole('button',{name:'Отменить',exact:true}).click();
    await page.locator('#journal-reason').fill('Отмена через журнал');
    await page.getByRole('button',{name:'Отменить покупку и вернуть снежинки'}).click();
    await page.locator('#journal-dialog').waitFor({state:'hidden'});
    await spectator.locator('#room-scene [data-item=mandarins]').waitFor({state:'detached'});
    assert.equal(await balance(),effective);
    await page.locator('#journal-kind').selectOption('credit');
    await page.getByRole('button',{name:'Корректировать',exact:true}).click();
    await page.locator('#journal-amount').fill(String(effective+3));
    await page.locator('#journal-reason').fill('Новая сумма через журнал');
    await page.getByRole('button',{name:'Сохранить корректировку'}).click();
    await page.locator('#journal-dialog').waitFor({state:'hidden'});
    assert.equal(await balance(),effective+3);
    assert.equal((await journal()).operations.find(o=>o.id===creditId).effectiveAmount,effective+3);

    // Independent team balances and duplicate requests must remain consistent under concurrent writes.
    for (const amount of [0,-1,1.5,'10'])
      assert.equal((await send(0,{type:'credit',team:'window',amount})).status(),400);
    const windowCredit={type:'credit',team:'window',amount:10};
    const replayKey=randomUUID();
    const credits=await Promise.all([
      send(0,windowCredit,replayKey),send(0,windowCredit,replayKey),
      send(1,{type:'credit',team:'tv',amount:7})
    ]);
    assert.ok(credits.every(response=>response.status()===200));
    const teamBalance=async(team:string)=>(await state()).teams.find(entry=>entry.id===team).balance;
    assert.equal(await teamBalance('window'),10);
    assert.equal(await teamBalance('tv'),7);
    assert.equal((await journal()).operations.filter(o=>o.command.type==='credit' && o.command.team==='window').length,1);
    const competingBuys=await Promise.all([
      send(0,{type:'buy',team:'window',item:'glass-1'}),
      send(1,{type:'buy',team:'window',item:'glass-2'})
    ]);
    assert.deepEqual(competingBuys.map(response=>response.status()).sort(),[200,409]);
    const bought=competingBuys[0].status()===200?'glass-1':'glass-2';
    assert.equal(await teamBalance('window'),bought==='glass-1'?5:0);
    assert.deepEqual((await state()).purchased.filter(item=>item.startsWith('glass-')),[bought]);
    assert.deepEqual(errors,[]);

    // The same game can be mounted inside a separate path of an existing domain.
    prefixedServer=createApp(config,'/new-year');
    prefixedServer.listen(0,'127.0.0.1'); await once(prefixedServer,'listening');
    const mounted=await browser.newContext({baseURL:'http://127.0.0.1:'+prefixedServer.address().port});
    const mountedPage=await mounted.newPage();
    const outsideRequests: string[]=[];
    mountedPage.on('request',req=>{
      const url=new URL(req.url());
      if (url.protocol==='http:' && url.hostname==='127.0.0.1' && !url.pathname.startsWith('/new-year')) outsideRequests.push(url.pathname);
    });
    assert.equal((await mounted.request.get('/api/state')).status(),404);
    assert.equal((await mounted.request.get('/new-year',{maxRedirects:0})).headers().location,'/new-year/');
    await mountedPage.goto('/new-year/');
    await mountedPage.getByRole('link',{name:'На карту',exact:true}).click();
    await mountedPage.locator('#map-img').evaluate(el=>el.decode());
    await mountedPage.getByRole('button',{name:'К карте',exact:true}).click();
    await mountedPage.getByRole('link',{name:'Главное меню',exact:true}).click();
    await mountedPage.getByRole('link',{name:'Для организаторов',exact:true}).click();
    await mountedPage.waitForURL('**/new-year/login');
    await mountedPage.getByLabel('Логин').fill(first.login);
    await mountedPage.getByLabel('Пароль').fill(first.password);
    await mountedPage.getByRole('button',{name:'Войти',exact:true}).click();
    await mountedPage.waitForURL('**/new-year/admin');
    assert.equal((await mounted.cookies()).find(cookie=>cookie.name==='ny_session')?.path,'/new-year/');
    await mountedPage.getByRole('button',{name:'Журнал операций',exact:true}).click();
    await mountedPage.getByRole('button',{name:'К активным покупкам'}).click();
    assert.equal((await mounted.request.get('/new-year/api/admin/journal')).status(),200);
    await mountedPage.getByRole('button',{name:'Выйти'}).click();
    await mountedPage.waitForURL('**/new-year/login');
    assert.equal((await mounted.request.get('/new-year/api/admin/journal')).status(),401);
    assert.deepEqual(outsideRequests,[]);
  } finally {
    try {
      await browser?.close();
      if (server) {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
      if (prefixedServer) {prefixedServer.closeAllConnections();await new Promise<void>(resolve=>prefixedServer.close(()=>resolve()));}
      await pool?.end();
      if (created) await maintenance.query('DROP DATABASE '+database);
    } finally {
      await maintenance.end();
      if (previous===undefined) delete process.env.PGDATABASE; else process.env.PGDATABASE=previous;
    }
  }
});
