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
    [c => { c.route[1].via = [[10,105]]; }, /via/],
    [c => { c.route[1].portrait = 'unknown'; }, /portrait/],
    [c => { c.route[2].task.url = 'about:blank'; }, /task.url/],
    [c => { c.finale.call = 'about:blank'; }, /finale.call/],
    [c => { c.images.map = 'missing.webp'; }, /images.map/],
  ] as const) {
    const config = structuredClone(source);
    change(config); writeFileSync(file, JSON.stringify(config));
    assert.throws(() => loadConfig(file), expected);
  }
});

test('В каждой зоне пять категорий с двумя шкалами цен', () => {
  const {zones,items} = loadConfig();
  assert.equal(zones.length,4);
  for (const zone of zones) {
    const groups = Object.groupBy(items.filter(i => i.zone === zone.id),i => i.category);
    assert.equal(Object.keys(groups).length,5);
    for (const group of Object.values(groups)) {
      const slots = new Set(group.map(i => i.slot));
      assert.ok(slots.size === 1 || slots.size === 4);
      assert.deepEqual(group.map(i => i.price),slots.size === 1 ? [10,15,20,25] : [5,10,15,20]);
    }
  }
  assert.equal(new Set(items.map(i => i.zone + '/' + i.slot)).size,53);
});

test('Меню, правила, примерка и финал на небольших экранах', {timeout:60000}, async () => {
  const config = loadConfig();
  const server = createApp(config);
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'});
    const page = await browser.newPage({baseURL:'http://127.0.0.1:' + server.address().port});
    page.setDefaultTimeout(6000);
    await page.route('**/api/state', req => req.fulfill({json:{
      ...config, version:1, current:config.route.length-1, treeReceived:true,
      teams:config.teams.map(team => ({...team,balance:15})),
      purchased:['festoon-2','gifts-3','screen-2'], finale:{call:config.finale.call,video:'/api/finale/video'}
    }}));
    for (const [width,height] of [[320,568],[568,320],[844,390]]) {
      await page.setViewportSize({width,height});
      await page.goto('/');
      await page.locator('#room-preview #room-tree').waitFor();
      assert.ok(await page.locator('.postcard-label').evaluateAll(labels =>
        labels.every(label => label.getBoundingClientRect().bottom <= window.innerHeight)));
      await page.locator('a[href="#map"]').click();
      await page.locator('#map').waitFor();
      const help = page.locator('#instructions');
      if (!await help.isVisible()) await page.locator('#help').click();
      assert.equal(await help.evaluate(el => el.scrollTop),0);
      await help.locator('button').click();
      await page.locator('#map a[href="#home"]').click();
      await page.locator('a[href="#room"]').click();
      const tree = await page.locator('#room-tree').boundingBox();
      const label = await page.locator('.room-object[data-zone=tree] .map-label').boundingBox();
      assert.ok(Math.abs(tree.x + tree.width/2 - label.x - label.width/2) < 2);
      assert.ok(label.y + label.height <= height);
      await page.locator('#room-zones [data-zone=table]').click();
      await page.getByRole('button',{name:'Посуда',exact:true}).click();
      const last = page.locator('.product-card').last();
      await last.click();
      assert.ok(await last.evaluate(card => {
        const status = card.querySelector('.product-status')!.getBoundingClientRect();
        return status.bottom <= card.getBoundingClientRect().bottom &&
          status.bottom <= card.parentElement!.getBoundingClientRect().bottom + 1;
      }));
      await page.getByRole('button',{name:'Еда',exact:true}).click();
      assert.equal(await page.locator('#catalog').evaluate(el => el.scrollTop),0);
      await page.keyboard.press('Escape');
      if (await page.locator('#find-tv').isVisible()) await page.locator('#find-tv').click();
      for (const selector of ['#television','#room-zones [data-zone=tv] .map-label']) {
        const box = await page.locator(selector).boundingBox();
        const call = await page.locator('#call a').boundingBox();
        assert.ok(box.y + box.height <= call.y || box.x + box.width <= call.x,
          `${width} ${selector}: ${JSON.stringify({box,call})}`);
        await page.locator(selector).click({trial:true});
      }
    }
    // Stop polling while the test's state route is still installed.
    await page.goto('about:blank');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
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
    await guest.locator('#room-preview .room-layer').first().waitFor({state:'attached'});
    assert.equal(await guest.locator('#room-preview #room-tree').isVisible(),false);
    await guest.getByRole('link',{name:'В квартиру',exact:true}).click();
    await guest.getByRole('heading',{name:'Квартира Дяди Фёдора'}).waitFor();
    assert.equal(await guest.locator('#room-tree').isVisible(),false);
    assert.equal(await guest.locator('.room-object[data-zone=tree]').count(),0);
    assert.equal(await guest.getByRole('link',{name:/карт/i}).count(),0);
    assert.equal(await guest.getByRole('button',{name:/Смотреть поздравление/}).count(),0);
    await guest.goBack();
    await guest.getByRole('link',{name:'На карту',exact:true}).click();
    const help = guest.getByRole('dialog',{name:'Как играть'});
    await help.waitFor();
    await help.getByRole('button').click();
    await guest.reload();
    assert.equal(await help.isVisible(),false);
    await guest.getByRole('button',{name:'Как играть'}).click();
    await help.getByRole('button').click();
    await waitText(guest,'#current','Старт');
    const busClearsLabel = () => guest.evaluate(() =>
      document.getElementById('current')!.getBoundingClientRect().bottom <
      document.getElementById('bus')!.getBoundingClientRect().top);
    assert.ok(await busClearsLabel());
    assert.equal(await guest.getByRole('link',{name:/квартир/i}).count(),0);
    assert.equal(await guest.locator('.map-marker:disabled').count(),5);
    const previewMatchesMap = () => guest.evaluate(() => {
      const img = (id:string) => document.getElementById(id) as HTMLImageElement;
      const preview = img('preview-bus'), bus = img('bus');
      return img('preview-map-img').src === img('map-img').src && !preview.hidden &&
        preview.style.left === bus.style.left && preview.style.top === bus.style.top &&
        preview.style.getPropertyValue('--facing') === bus.style.getPropertyValue('--facing');
    });
    assert.ok(await previewMatchesMap());
    const beforeStart = await state();
    assert.equal(beforeStart.treeReceived,false);
    assert.equal(beforeStart.route.length,6);
    // Compare the last timed frame with the parked bus, including the next departure.
    const rides = await guest.evaluate(route => route.slice(1).map((_, current) => {
      const travel = {to:current+1,startedAt:1000,arrivesAt:11000};
      const at = (now, paused=null) => window.ridePosition({route,current,travel,studio:{paused}},now);
      const parked = index => window.ridePosition({route,current:index});
      const xy = ({x,y}) => [x,y];
      let previous = at(1000), turns = 0, maxStep = 0;
      for (let time=1050; time<=11000; time+=50) {
        const point = at(time);
        maxStep = Math.max(maxStep,Math.hypot((point.x-previous.x)*16,(point.y-previous.y)*9));
        if (point.facing !== previous.facing) turns++;
        previous = point;
      }
      return {start:xy(at(1000)),from:xy(parked(current)),end:xy(previous),to:xy(parked(current+1)),
        midway:xy(at(6000)),paused:xy(at(9000,6000)),turns,maxStep};
    }),beforeStart.route);
    for (const ride of rides) {
      assert.deepEqual(ride.start,ride.from);
      assert.deepEqual(ride.end,ride.to);
      assert.deepEqual(ride.paused,ride.midway);
      assert.ok(ride.maxStep > 0 && ride.maxStep < 10);
      assert.ok(ride.turns <= 2);
    }
    assert.ok(beforeStart.route.slice(1).every(p => !p.task && !p.dialogue));
    const granted = guest.waitForResponse(res => res.url().endsWith('/api/start'));
    await guest.getByRole('button',{name:'Старт',exact:true}).click();
    assert.equal((await granted).status(),200);
    await other.request.post('/api/start',{data:{}});
    await guest.getByRole('dialog',{name:'Старт',exact:true}).waitFor();
    assert.equal(await guest.locator('#stop-dialog').getAttribute('data-scene'),'start');
    await guest.locator('#next-line').click();
    await waitText(guest,'#dialogue',config.route[0].dialogue[1]);
    await guest.locator('#stop-dialog .quiet').click();
    const initial = await state();
    assert.equal(initial.treeReceived,true);
    assert.equal(initial.version,beforeStart.version+1);
    assert.equal(initial.current,0);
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
    await waitText(guest,'#current','Снежная королева');
    await guest.getByRole('img',{name:'Автобус: Снежная королева'}).waitFor();
    const [start, queen, cub] = beforeStart.route;
    await guest.waitForFunction(([from, to]) => {
      const x = parseFloat(document.getElementById('bus').style.left);
      return x > from && x < to;
    },[start.x,queen.x]);
    await guest.waitForFunction(x => document.getElementById('bus').style.left === x+'%',queen.x);
    await guest.reload();
    await waitText(guest,'#current','Снежная королева');
    assert.equal(await guest.locator('#bus').evaluate(el => el.style.getPropertyValue('--facing')),'-1');
    assert.ok(await busClearsLabel());
    const city = name => guest.getByRole('button',{name,exact:true});
    async function checkScene(id: string, name: string) {
      await waitText(guest,'#stop-name',name);
      const scene = guest.locator('#stop-dialog[open]');
      assert.equal(await scene.getAttribute('data-scene'),id);
      assert.equal(await scene.locator('#portrait').getAttribute('data-guide'),id);
      assert.equal(await scene.evaluate(el => el.clientHeight),844);
    }
    await city('Снежная королева').click();
    await checkScene('queen','Снежная королева');
    await waitText(guest,'#dialogue',config.route[1].dialogue[0]);
    await city('Далее').click();
    await waitText(guest,'#dialogue',config.route[1].dialogue[1]);
    await city('К заданию').click();
    await waitText(guest,'.story-task',config.route[1].task.text);
    await guest.locator('#stop-dialog .quiet').click();
    await desk.getByRole('button',{name:'Снежинки и покупки'}).click();
    await desk.getByLabel('Количество').fill(String(item.price + 3));
    await desk.getByRole('button',{name:'Начислить',exact:true}).click();
    await guest.locator('#map-wallet summary').click();
    await waitText(guest,'#balances li',String(item.price + 3) + ' ❄');
    await guest.getByRole('link',{name:'Главное меню',exact:true}).click();
    await guest.locator('#room-preview #room-tree').waitFor();
    await guest.getByRole('link',{name:'В квартиру',exact:true}).click();
    const table = guest.getByRole('button',{name:zone.name,exact:true});
    await guest.locator('#room-tree').waitFor();
    await city('К телевизору').click();
    await city('Телевизор').click();
    assert.equal(await guest.locator('#categories button').count(),5);
    await guest.keyboard.press('Escape');
    await city('Окно').click();
    const curtains = guest.locator('#detail-decor .drapes');
    assert.equal(await curtains.count(),1);
    assert.equal(await curtains.getAttribute('data-item'),null);
    for (const id of ['curtains-4','curtains-2']) {
      await guest.locator('#catalog button[data-item="' + id + '"]').click();
      assert.equal(await curtains.count(),1);
      assert.equal(await curtains.getAttribute('data-item'),id);
    }
    await city('Сбросить примерку').click();
    assert.equal(await curtains.getAttribute('data-item'),null);
    await city('Гирлянды').click();
    await guest.getByRole('button',{name:/Гирлянда-сеточка/}).click();
    await guest.locator('.detail-item[data-item="mesh-2"] svg').first().waitFor();
    await guest.keyboard.press('Escape');
    await city('К ёлке').click();
    const tree = await guest.locator('#room-tree').boundingBox();
    assert.ok(tree.x >= 0 && tree.x + tree.width <= 390);
    await table.click();
    await waitText(guest,'#catalog',item.price + ' ❄');
    const product = guest.locator('#catalog .product-card').first();
    await product.click();
    assert.equal(await product.getAttribute('aria-pressed'),'true');
    await guest.locator('#detail-decor .detail-item').waitFor();
    const shelf = await guest.locator('.product-shelf').boundingBox();
    assert.ok(shelf.y > 300 && shelf.y + shelf.height <= 844);
    assert.deepEqual((await state()).purchased,[]);
    await product.click();
    assert.equal(await guest.locator('#detail-decor .detail-item').count(),0);
    await city('Скатерти').click();
    await product.click();
    await guest.locator('.product-card').nth(1).click();
    assert.equal(await guest.locator('.detail-item').count(),1);
    await city('Еда').click();
    await product.click();
    await guest.locator('.product-card').nth(1).click();
    assert.equal(await guest.locator('.detail-item').count(),3);
    await city('Сбросить примерку').click();
    assert.equal(await guest.locator('.detail-item').count(),0);
    assert.equal(await guest.locator('#categories [aria-pressed=true]:focus').count(),1);
    await city('Сладости и фрукты').click();
    await product.focus();
    assert.deepEqual((await state()).purchased,[]);
    const sent = desk.waitForRequest(req => req.url().endsWith('/api/admin/command') && req.postDataJSON().type === 'buy');
    await desk.getByRole('button',{name:'Провести покупку'}).click();
    const submitted = (await sent).postDataJSON();
    await waitText(guest,'#catalog','В квартире');
    assert.ok(await product.isDisabled());
    assert.equal(await guest.locator('#categories [aria-pressed=true]:focus').count(),1);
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
    await table.click();
    await waitText(guest,'#catalog-dialog #connection','Нет связи');
    await guest.keyboard.press('Escape');
    await guest.getByRole('link',{name:'Главное меню',exact:true}).click();
    await waitText(guest,'#home #connection','Нет связи');
    const advance = {type:'advance',version:afterBuy.version};
    const moves = await Promise.all([send(admin,advance),send(other,advance)]);
    assert.deepEqual(moves.map(r => r.status()).sort(),[200,409]);
    await participant.setOffline(false);
    await guest.evaluate(() => window.dispatchEvent(new Event('focus')));
    await guest.locator('#connection').waitFor({state:'hidden'});
    await guest.locator('#room-preview .decoration[data-item="' + item.id + '"]').waitFor();
    await guest.getByRole('link',{name:'На карту',exact:true}).click();
    await waitText(guest,'#current','Умка');
    assert.equal(await guest.locator('#bus').evaluate(el => el.style.left),cub.x+'%');
    await city('Умка').click();
    await checkScene('cub','Умка');
    await city('Далее').click();
    assert.equal((await send(admin,{type:'advance',version:(await state()).version})).status(),200);
    await waitText(guest,'#current','Ну, погоди!');
    await waitText(guest,'#dialogue',config.route[2].dialogue[1]);
    await city('К заданию').click();
    await waitText(guest,'.story-task','Прошедшее задание');
    assert.equal(await guest.locator('.story-task a').getAttribute('href'),config.route[2].task.url);
    assert.equal(await city('К текущей остановке').count(),0);
    await guest.locator('#stop-dialog .quiet').click();
    assert.equal(await guest.locator('.map-marker:focus').count(),1);
    await guest.locator('#show-current').click();
    await city('Ну, погоди!').click();
    await checkScene('skater','Волк');
    await guest.locator('#stop-dialog .quiet').click();
    assert.equal(await guest.locator('.map-marker:focus').count(),1);
    await city('Снежная королева').click();
    await city('Далее').click();
    await city('К заданию').click();
    await waitText(guest,'.story-task','Прошедшее задание');
    await guest.locator('#stop-dialog .quiet').click();
    await desk.getByRole('button',{name:'Маршрут',exact:true}).click();
    for (const stop of config.route.slice(4)) {
      assert.equal((await send(admin,{type:'advance',version:(await state()).version})).status(),200);
      await waitText(desk,'#from-name',stop.name);
      if (stop.id === 'town-4') {
        await waitText(guest,'#current','Щелкунчик');
        await guest.locator('#show-current').click();
        await city(stop.name).click();
        await checkScene('nutcracker','Щелкунчик');
        assert.equal(await guest.locator('#portrait').evaluate(el =>
          new DOMMatrix(getComputedStyle(el).transform).a),-1);
        await city('Далее').click();
        await city('К заданию').click();
        await waitText(guest,'.story-task',stop.task.text);
        await guest.locator('#stop-dialog .quiet').click();
      }
    }
    await waitText(guest,'#current','У Дяди Фёдора');
    await desk.getByRole('button',{name:'Финал',exact:true}).click();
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
    assert.equal(log.rows[0].count,9);
    await desk.getByRole('button',{name:'Выйти'}).click(); await desk.waitForURL('**/login');
    assert.equal((await send(admin,{type:'credit',team:zone.team,amount:1})).status(),401);
    assert.deepEqual(errors,[]);

    // Reconstruct the three-stop database while keeping the purchases and open finale.
    await pool.query(`DELETE FROM schema_migrations WHERE version=2;
      ALTER TABLE game DROP COLUMN tree_received;
      DELETE FROM route_stops WHERE position BETWEEN 2 AND 4;
      UPDATE route_stops SET position=2 WHERE id='home'`);
    await initialize(config);
    assert.deepEqual(await state(),{...finalState,version:finalState.version+1});
    await pool.query("UPDATE game SET stop_id='start',tree_received=false,video_open=false,call_open=false");
    await pool.query('UPDATE accounts SET balance=500');
    const buyTree = {type:'buy',team:'tree',item:'balls-1'};
    assert.equal((await send(other,buyTree)).status(),409);
    assert.equal((await send(other,{type:'advance',version:(await state()).version})).status(),200);
    assert.equal((await state()).treeReceived,true);
    assert.equal((await send(other,buyTree)).status(),200);
    const choices = ['cloth-1','cloth-2'].map(item => send(other,{type:'buy',team:'table',item}));
    assert.deepEqual((await Promise.all(choices)).map(r=>r.status()).sort(),[200,409]);
    for (const item of ['food-1','food-2','drink-1','drink-2'])
      assert.equal((await send(other,{type:'buy',team:'table',item})).status(),200);
    const decorated = await state();
    assert.equal(decorated.purchased.length,7);
    assert.equal(decorated.teams.find(t=>t.id==='table').balance,
      500-30-(decorated.purchased.includes('cloth-1') ? 10 : 15));
    // Timed departure is persisted and the destination is revealed on arrival only.
    const timed = await state();
    const director = await other.newPage();
    await director.goto('/admin');
    await guest.goto('/#map');
    await waitText(guest,'#current',timed.route[timed.current].name);
    // Include the medallion in each stop's bounds on both maps.
    for (const page of [guest,director]) {
      const original = page.viewportSize()!;
      const mini = page === director;
      const selector = mini ? '#director-bus' : '#bus';
      await page.locator(selector).waitFor();
      assert.deepEqual(await page.locator('.marker-dot').allTextContents(),['❄','1','2','3','4','★']);
      for (const width of [320,1100,1600]) {
        await page.setViewportSize({width,height:width < 500 ? 700 : 720});
        const collision = await page.evaluate(({route,mini,selector}) => {
          const world = document.querySelector(mini ? '#director-map' : '#map .map-world')!.getBoundingClientRect();
          const bus = document.querySelector<HTMLImageElement>(selector)!;
          const labels = [...document.querySelectorAll(mini ? '.director-marker' : '#stops .map-marker')]
            .map(el => el.getBoundingClientRect());
          if (labels.length !== route.length) return 'Missing stops';
          for (const [i,label] of labels.entries()) {
            const roadY = world.top + world.height * route[i].y/100;
            if (label.bottom >= roadY) return 'Below road: ' + route[i].name;
          }
          for (let i=1; i<route.length; i++) {
            for (let j=0; j<=300; j++) {
              const point = window.positionAlongRoute(route[i-1],route[i],j/300);
              const x = world.left + world.width * point.x/100;
              const y = world.top + world.height * point.y/100;
              const angle = point.tilt*Math.PI/180;
              const halfWidth = bus.width/2 + bus.height*.88*Math.abs(Math.sin(angle));
              const rise = bus.width/2*Math.abs(Math.sin(angle));
              const index = labels.findIndex(r => r.left < x+halfWidth && r.right > x-halfWidth &&
                r.top < y+bus.height*.12+rise && r.bottom > y-bus.height*.88-rise);
              if (index >= 0) return route[index].name;
            }
          }
          return null;
        },{route:timed.route,mini,selector});
        assert.equal(collision,null,selector + ' · ' + width + ' · ' + collision);
      }
      await page.setViewportSize(original);
    }
    const beforeRide = await guest.locator('#bus').evaluate(el => parseFloat(el.style.left));
    await director.locator('#departure [name=minutes]').fill('0');
    await director.locator('#departure [name=seconds]').fill('4');
    const departing = director.waitForRequest(req=>req.url().endsWith('/api/admin/command') && req.postDataJSON().type==='depart');
    await director.getByRole('button',{name:'Отправить автобус'}).click();
    const departure = (await departing).postDataJSON();
    await director.locator('#ride-active').waitFor();
    await waitText(director,'#gate-label','В пути');
    assert.equal(await director.locator('.road-barrier').count(),0);
    assert.equal(await guest.locator('.road-barrier').count(),0);
    assert.equal((await send(other,{type:'depart',version:departure.version,seconds:4},departure.requestId)).status(),200);
    const travelling = await state();
    assert.equal(travelling.current,timed.current);
    assert.equal(travelling.travel.to,timed.current+1);
    assert.equal(travelling.route[travelling.travel.to].dialogue,undefined);
    assert.equal((await send(other,{type:'advance',version:travelling.version})).status(),409);
    await guest.locator('#map-trip-status').waitFor();
    assert.ok(await previewMatchesMap());
    await guest.waitForFunction(x=>Math.abs(parseFloat(document.getElementById('bus').style.left)-x)>.12,beforeRide);
    await waitText(guest,'#current',timed.route[timed.current+1].name);
    await waitText(director,'#from-name',timed.route[timed.current+1].name);
    const arrived = await state();
    assert.equal(arrived.travel,null);
    assert.equal(arrived.current,timed.current+1);
    assert.ok(arrived.route[arrived.current].dialogue);

    // Authorized text editing updates actual participant state and survives initialization.
    assert.equal((await participant.request.get('/api/admin/content')).status(),401);
    const fields = await (await other.request.get('/api/admin/content')).json();
    const field = fields.find(entry=>entry.id==='home.map');
    assert.equal((await send(other,{type:'editText',field:field.id,value:'На зимнюю карту',previous:field.value})).status(),200);
    assert.equal((await send(other,{type:'editText',field:field.id,value:'Конфликт',previous:field.value})).status(),409);
    await guest.goto('/');
    await guest.getByRole('link',{name:'На зимнюю карту',exact:true}).waitFor();
    assert.equal((await send(other,{type:'editText',field:'route.town-3.line.0',value:'Новая реплика',previous:config.route[3].dialogue[0]})).status(),200);
    assert.equal((await state()).route[3].dialogue,undefined);
    await initialize(config);
    assert.equal((await state()).texts['home.map'],'На зимнюю карту');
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
