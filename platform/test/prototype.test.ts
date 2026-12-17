import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { loadConfig } from '../src/config.ts';
import { initialize, pool } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import { addAdmin } from '../src/auth.ts';

test('Конфигурация указывает поле ошибки до запуска сервера', t => {
  const dir = mkdtempSync(join(tmpdir(),'ny-config-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'game.json');
  const source = JSON.parse(readFileSync(new URL('../config/prototype.json',import.meta.url),'utf8'));
  for (const [change, expected] of [
    [c => { c.items[0].price = -1; }, /price/],
    [c => { c.items[0].zone = 'missing'; }, /zone/],
    [c => { c.route[1].id = c.route[0].id; }, /route/],
    [c => { c.finale.call = 'about:blank'; }, /finale.call/],
    [c => { c.images.map = 'missing.webp'; }, /images.map/],
  ] as const) {
    const config = structuredClone(source);
    change(config); writeFileSync(file, JSON.stringify(config));
    assert.throws(() => loadConfig(file), expected);
  }
});

test('Сквозной сценарий с PostgreSQL и независимыми браузерами', {timeout:120000}, async () => {
  const maintenance = new pg.Client();
  const database = 'ny_test_' + randomUUID().replaceAll('-','');
  await maintenance.connect();
  let created = false, browser, server;
  const previousDatabase = process.env.PGDATABASE;
  try {
    await maintenance.query('CREATE DATABASE ' + database);
    created = true;
    process.env.PGDATABASE = database;
    const config = loadConfig();
    await initialize(config);
    const credentials = {login:'leader',password:await addAdmin('leader')};
    const second = {login:'second',password:await addAdmin('second')};
    server = createApp(config);
    server.listen(0,'127.0.0.1'); await once(server,'listening');
    const baseURL = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
    const participant = await browser.newContext({baseURL,viewport:{width:390,height:844}});
    const admin = await browser.newContext({baseURL});
    const other = await browser.newContext({baseURL});
    for (const context of [participant,admin,other]) context.setDefaultTimeout(12000);
    const guest = await participant.newPage(), desk = await admin.newPage();
    const errors: string[] = [];
    for (const page of [guest,desk]) page.on('pageerror', error => errors.push(error.message));
    const state = async () => (await participant.request.get('/api/state')).json();
    const send = async (client, command, requestId = randomUUID()) =>
      client.request.post('/api/admin/command',{data:{...command,requestId}});
    const waitText = (page, selector, text) => page.locator(selector).filter({hasText:text}).first().waitFor({timeout:10000});

    assert.equal((await participant.request.get('/api/health')).status(),200);
    await guest.goto('/');
    await guest.getByRole('heading',{name:'Новогоднее путешествие'}).waitFor();
    await guest.getByRole('link',{name:'В квартиру',exact:true}).click();
    await guest.getByRole('heading',{name:'Квартира Дяди Фёдора'}).waitFor();
    assert.equal(await guest.getByRole('link',{name:/карт/i}).count(),0);
    assert.equal(await guest.getByRole('button',{name:/Смотреть поздравление/}).count(),0);
    await guest.goBack();
    await guest.getByRole('link',{name:'На карту',exact:true}).click();
    await waitText(guest,'#current','Старт');
    assert.equal(await guest.getByRole('link',{name:/квартир/i}).count(),0);
    assert.equal(await guest.getByRole('button',{name:'Тестовый город',exact:true}).isDisabled(),true);
    await guest.getByRole('button',{name:'Старт',exact:true}).click();
    await guest.getByRole('dialog',{name:'Старт',exact:true}).waitFor();
    await guest.getByRole('button',{name:'Закрыть',exact:true}).click();
    const initial = await state();
    assert.deepEqual(initial.teams.map(t => t.balance),[0,0,0,0]);
    assert.deepEqual(initial.purchased,[]);
    assert.deepEqual(initial.finale,{});
    assert.ok(!JSON.stringify(initial).includes(config.finale.call));
    assert.ok(!JSON.stringify(initial).includes(config.finale.video));
    assert.ok(!JSON.stringify(initial).includes(credentials.login));
    assert.equal((await participant.request.get('/api/finale/video')).status(),404);
    assert.equal((await participant.request.get('/media/' + config.finale.video)).status(),404);
    assert.equal((await participant.request.get('/config/prototype.json')).status(),404);
    assert.equal((await send(participant,{type:'openVideo'})).status(),401);
    assert.equal((await participant.request.get('/admin',{maxRedirects:0})).status(),303);
    await desk.goto('/admin');
    await desk.getByLabel('Логин').fill(credentials.login);
    await desk.getByLabel('Пароль').fill(credentials.password);
    await desk.getByRole('button',{name:'Войти',exact:true}).click();
    await desk.waitForURL('**/admin');
    assert.equal((await other.request.post('/api/login',{data:second})).status(),200);
    assert.equal((await send(admin,{type:'openCall'})).status(),409);
    const item = config.items[0], zone = config.zones.find(z => z.id === item.zone)!;
    const buy = {type:'buy',item:item.id,team:zone.team};
    assert.equal((await send(admin,buy)).status(),409);
    assert.equal((await send(admin,{...buy,team:'window'})).status(),400);

    await desk.getByRole('button',{name:'Следующая остановка'}).click();
    await waitText(guest,'#current','Тестовый город');
    await guest.getByRole('img',{name:'Автобус: Тестовый город'}).waitFor();
    await desk.getByLabel('Количество').fill(String(item.price + 3));
    await desk.getByRole('button',{name:'Начислить',exact:true}).click();
    await guest.locator('#map-wallet summary').click();
    await waitText(guest,'#balances li',String(item.price + 3) + ' ❄');
    await guest.getByRole('link',{name:'Главное меню',exact:true}).click();
    await guest.getByRole('link',{name:'В квартиру',exact:true}).click();
    const table = guest.getByRole('button',{name:zone.name,exact:true});
    await table.click();
    await waitText(guest,'#catalog',item.price + ' ❄');
    const product = guest.locator('#catalog .product-card').first();
    await product.click();
    assert.equal(await product.getAttribute('aria-pressed'),'true');
    await guest.locator('#detail-decor .detail-item').waitFor();
    assert.deepEqual((await state()).purchased,[]);
    await product.click();
    assert.equal(await guest.locator('#detail-decor .detail-item').count(),0);
    const sent = desk.waitForRequest(req => req.url().endsWith('/api/admin/command') && req.postDataJSON().type === 'buy');
    await desk.getByRole('button',{name:'Провести покупку'}).click();
    const submitted = (await sent).postDataJSON();
    await waitText(guest,'#catalog','В квартире');
    assert.ok(await product.isDisabled());
    await guest.getByRole('button',{name:/К комнате/}).click();
    await guest.getByRole('img',{name:item.name,exact:true}).waitFor();
    assert.equal((await send(admin,buy,submitted.requestId)).status(),200);
    assert.equal((await send(admin,{type:'credit',team:zone.team,amount:7},submitted.requestId)).status(),409);
    assert.equal((await send(other,buy)).status(),409);
    const afterBuy = await state();
    assert.equal(afterBuy.teams.find(t => t.id===zone.team).balance,3);
    assert.deepEqual(afterBuy.purchased,[item.id]);
    await guest.reload();
    await table.click(); await waitText(guest,'#catalog','В квартире');
    await guest.keyboard.press('Escape');
    assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true);

    await participant.setOffline(true);
    await guest.evaluate(() => window.dispatchEvent(new Event('focus')));
    await waitText(guest,'#connection','Нет связи');
    await guest.getByRole('img',{name:item.name,exact:true}).waitFor();
    const advance = {type:'advance',version:afterBuy.version};
    const moves = await Promise.all([send(admin,advance),send(other,advance)]);
    assert.deepEqual(moves.map(r => r.status()).sort(),[200,409]);
    await participant.setOffline(false);
    await guest.evaluate(() => window.dispatchEvent(new Event('focus')));
    await guest.getByRole('link',{name:'Главное меню',exact:true}).click();
    await guest.getByRole('link',{name:'На карту',exact:true}).click();
    await waitText(guest,'#current','У Дяди Фёдора');
    await desk.getByRole('button',{name:'Открыть общий звонок'}).click();
    await guest.getByRole('link',{name:'Открыть общий звонок'}).waitFor();
    assert.equal((await state()).finale.video,undefined);
    assert.equal((await participant.request.get('/api/finale/video')).status(),404);
    await desk.getByRole('button',{name:'Открыть поздравление'}).click();
    await guest.getByRole('link',{name:'Главное меню',exact:true}).click();
    await guest.getByRole('link',{name:'В квартиру',exact:true}).click();
    const television = guest.getByRole('button',{name:/Смотреть поздравление/});
    await television.click();
    await guest.locator('video').waitFor();
    const range = await participant.request.get('/api/finale/video',{headers:{Range:'bytes=0-7'}});
    assert.equal(range.status(),206); assert.equal((await range.body()).length,8);
    await guest.locator('video').evaluate(async (v: HTMLVideoElement) => { v.muted=true; await v.play(); });
    await guest.waitForFunction(() => document.querySelector('video').currentTime > 0);
    await guest.keyboard.press('Escape');
    await guest.locator('video').waitFor({state:'detached'});
    await guest.reload(); await television.waitFor();
    await guest.getByRole('link',{name:'Открыть общий звонок'}).waitFor();

    const finalState = await state();
    const port = server.address().port;
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    await initialize(config);
    server = createApp(config);
    server.listen(port,'127.0.0.1'); await once(server,'listening');
    assert.deepEqual(await state(),finalState);
    await guest.reload(); await television.click(); await guest.locator('video').waitFor();
    assert.equal((await admin.request.get('/admin',{maxRedirects:0})).status(),200);
    const log = await pool.query('SELECT count(*)::int AS count FROM operations');
    assert.equal(log.rows[0].count,6);
    await desk.getByRole('button',{name:'Выйти'}).click(); await desk.waitForURL('**/login');
    assert.equal((await send(admin,{type:'credit',team:zone.team,amount:1})).status(),401);
    assert.deepEqual(errors,[]);
  } finally {
    try {
      await browser?.close();
      if (server) await new Promise(resolve => server.close(resolve));
      await pool.end();
      if (created) await maintenance.query('DROP DATABASE ' + database);
    } finally {
      await maintenance.end();
      if (previousDatabase === undefined) delete process.env.PGDATABASE;
      else process.env.PGDATABASE = previousDatabase;
    }
  }
});
