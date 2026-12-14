'use strict';
const byId = id => document.getElementById(id);
if (location.protocol === 'file:') {
  for (const link of document.querySelectorAll('a[href="/admin"]')) link.href = 'http://localhost:3000/admin';
}
let routeState;
let tripFrame;
function centerMap(stop) {
  if (!routeState || byId('map').hidden) return;
  const viewport = byId('map-viewport');
  const xs = routeState.route.map(point => viewport.scrollWidth * point.x / 100);
  const left = Math.min(...xs), right = Math.max(...xs);
  const centerX = right - left + 160 <= viewport.clientWidth
    ? (left + right) / 2 : viewport.scrollWidth * stop.x / 100;
  viewport.scrollTo(centerX - viewport.clientWidth / 2,
    viewport.scrollHeight * stop.y / 100 - viewport.clientHeight / 2);
}
function centerOnCurrent() {
  if (routeState) centerMap(routeState.route[routeState.current]);
}
function parkBus() {
  cancelAnimationFrame(tripFrame);
  if (!routeState) return;
  const stop = routeState.route[routeState.current];
  byId('bus').style.removeProperty('transform');
  byId('bus').style.left = stop.x + '%';
  byId('bus').style.top = stop.y + '%';
  centerOnCurrent();
}
document.addEventListener('visibilitychange', parkBus);
function drive(from,to) {
  cancelAnimationFrame(tripFrame);
  const path = [[from.x,from.y],...(to.via || []),[to.x,to.y]];
  const distances = [0];
  for (let i=1; i<path.length; i++) {
    const dx = (path[i][0] - path[i-1][0]) * 16/9;
    const dy = path[i][1] - path[i-1][1];
    distances.push(distances[i-1] + Math.hypot(dx,dy));
  }
  const start = performance.now();
  function frame(now) {
    const t = Math.max(0,(now-start)/1800);
    if (t >= 1) return parkBus();
    const distance = distances.at(-1) * t*t*(3-2*t);
    const i = distances.findIndex(d => d > distance);
    if (i < 1) return parkBus();
    const part = (distance-distances[i-1]) / (distances[i]-distances[i-1]);
    const [x,y] = path[i].map((end,k) => path[i-1][k] + part*(end-path[i-1][k]));
    // Leave the flag, follow the painted road, then park beside the next flag.
    const offset = 50 + 58 * Math.max(0,1 - 5 * Math.min(t,1-t));
    byId('bus').style.transform = 'translate(-' + offset + '%, -75%)';
    byId('bus').style.left = x + '%';
    byId('bus').style.top = y + '%';
    centerMap({x,y});
    tripFrame = requestAnimationFrame(frame);
  }
  tripFrame = requestAnimationFrame(frame);
}
let instructionsSeen = false;
function showInstructions() {
  byId('map-wallet').open = false;
  byId('instructions').showModal();
  instructionsSeen = true;
  try { localStorage.setItem('ny-instructions','seen'); } catch {}
}
byId('help').onclick = showInstructions;
function navigate(event) {
  const room = location.hash === '#room';
  const map = location.hash === '#map';
  const home = !room && !map;
  byId('home').hidden = !home;
  byId('room').hidden = !room;
  byId('map').hidden = !map;
  byId('map-wallet').open = false;
  byId('room-wallet').open = false;
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  const prefix = map ? 'map-' : 'room-';
  byId(prefix + 'balances').append(byId('balances'));
  byId(prefix + 'call').append(byId('call'));
  byId(prefix + 'status').append(byId('connection'));
  parkBus();
  if (event) {
    const section = home ? 'home' : room ? 'room' : 'map';
    byId(section).querySelector('h1').focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  if (map) {
    try { instructionsSeen ||= localStorage.getItem('ny-instructions') === 'seen'; } catch {}
    if (!instructionsSeen) showInstructions();
  }
}
window.addEventListener('hashchange',navigate);
navigate();

let lastVideo;
let reading, line;
async function collectTree() {
  try {
    const reply = await fetch('/api/start',{method:'POST',headers:{'Content-Type':'application/json'},
      body:'{}',signal:AbortSignal.timeout(6000)});
    if (!reply.ok) throw Error();
    await refresh();
  } catch {
    byId('start-error').hidden = reading !== 0 || routeState.treeReceived;
  }
}
function renderStory() {
  const stop = routeState.route[reading];
  const past = reading < routeState.current;
  const task = line === stop.dialogue.length;
  byId('return-current').hidden = !past;
  byId('next-line').hidden = task || (!stop.task && line === stop.dialogue.length-1);
  byId('next-line').textContent = line === stop.dialogue.length-1 ? 'К заданию' : 'Далее';
  if (!task) {
    byId('dialogue').replaceChildren(element('p',stop.dialogue[line]));
    return;
  }
  const card = element('div',undefined,'story-task');
  card.append(element('h3',past ? 'Прошедшее задание' : 'Задание'),element('p',stop.task.text));
  if (stop.task.url) {
    const link = element('a','Открыть задание');
    link.href = stop.task.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    card.append(link);
  }
  byId('dialogue').replaceChildren(card);
}
function openStop(index) {
  reading = index;
  line = 0;
  const stop = routeState.route[index];
  byId('map-wallet').open = false;
  const scene = stop.portrait === 'nutcracker';
  const dialog = byId('stop-dialog');
  dialog.classList.toggle('nutcracker',scene);
  byId('stop-name').textContent = scene ? 'Щелкунчик' : stop.name;
  dialog.querySelector('.quiet').textContent = scene ? '← К карте' : 'Закрыть';
  byId('portrait').dataset.guide = stop.portrait || 'bus';
  byId('start-error').hidden = true;
  renderStory();
  if (!dialog.open) dialog.showModal();
  byId('next-line').focus();
  if (!index && !routeState.treeReceived) void collectTree();
}
byId('next-line').onclick = () => {
  line++;
  renderStory();
  if (byId('next-line').hidden) byId('stop-dialog').querySelector('a, .quiet').focus();
};
byId('return-current').onclick = () => { parkBus(); openStop(routeState.current); };
byId('show-current').onclick = parkBus;
new ResizeObserver(centerOnCurrent).observe(byId('map-viewport'));
for (const viewport of [byId('map-viewport'),byId('room-viewport')]) {
  let dragOrigin;
  viewport.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('button')) return;
    dragOrigin = {x:event.clientX, y:event.clientY, left:viewport.scrollLeft, top:viewport.scrollTop};
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener('pointermove', event => {
    if (dragOrigin) viewport.scrollTo(dragOrigin.left + dragOrigin.x - event.clientX,
      dragOrigin.top + dragOrigin.y - event.clientY);
  });
  viewport.addEventListener('lostpointercapture', () => { dragOrigin = undefined; });
}
function renderRoute(state, continuous) {
  const previous = routeState?.current;
  routeState = state;
  if (state.treeReceived) byId('start-error').hidden = true;
  if (previous === state.current) return;
  const stop = state.route[state.current];
  const bus = byId('bus');
  bus.alt = 'Автобус: ' + stop.name;
  bus.hidden = false;
  byId('show-current').hidden = false;
  byId('stops').replaceChildren(...state.route.map((point,index) => {
    const marker = element('button',undefined,'map-marker');
    marker.type = 'button';
    marker.style.left = point.x + '%';
    marker.style.top = point.y + '%';
    marker.disabled = index > state.current;
    if (index === state.current) marker.setAttribute('aria-current','step');
    const flag = element('span',undefined,'map-flag');
    flag.dataset.number = String(index + 1);
    flag.setAttribute('aria-hidden','true');
    const label = element('span',point.name,'map-label');
    if (index === state.current) label.id = 'current';
    marker.append(flag,label);
    marker.onclick = () => openStop(index);
    return marker;
  }));
  if (byId('stop-dialog').open) {
    byId('return-current').hidden = reading === state.current;
    const taskHeading = byId('dialogue').querySelector('h3');
    if (taskHeading && reading < state.current) taskHeading.textContent = 'Прошедшее задание';
  }
  if (continuous && previous + 1 === state.current && !document.hidden && !byId('map').hidden &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches) drive(state.route[previous],stop);
  else parkBus();
}
let selectedZone;
let previewItem;

function renderCatalog(state, zoneId) {
  const zone = state.zones.find(z => z.id === zoneId);
  if (!zone) return;
  byId('zone-name').textContent = zone.name;
  const catalog = byId('catalog');
  byId('detail-decor').replaceChildren();
  for (const item of state.items.filter(i => i.zone === zoneId)) {
    const bought = state.purchased.includes(item.id);
    let card = catalog.querySelector('[data-item="' + item.id + '"]');
    if (!card) {
      card = element('button',undefined,'product-card');
      card.type = 'button';
      card.dataset.item = item.id;
      const art = element('span',item.decoration,'product-art');
      art.setAttribute('aria-hidden','true');
      const info = element('span',undefined,'product-info');
      info.append(element('strong',item.name),element('span',item.price + ' ❄','product-price'),
        element('small',undefined,'product-status'));
      card.append(art,info);
      card.onclick = () => {
        previewItem = previewItem === item.id ? undefined : item.id;
        renderCatalog(routeState,zoneId);
      };
      catalog.append(card);
    }
    const preview = !bought && previewItem === item.id;
    card.disabled = bought;
    card.setAttribute('aria-pressed',String(preview || bought));
    card.querySelector('.product-status').textContent = bought ? 'В квартире' : preview ? 'Убрать из просмотра' : 'Предпросмотр';
    if (bought || preview) {
      const decoration = element('span',item.decoration,'detail-item');
      decoration.dataset.item = item.id;
      byId('detail-decor').append(decoration);
    }
  }
}
function renderRoom(state) {
  byId('room-tree').hidden = !state.treeReceived;
  byId('find-tree').hidden = !state.treeReceived;
  byId('decor').replaceChildren();
  for (const item of state.items.filter(i => state.purchased.includes(i.id))) {
    const decor = element('span',item.decoration,'decoration');
    decor.dataset.item = item.id;
    decor.setAttribute('role','img'); decor.setAttribute('aria-label',item.name);
    decor.style.left = item.x + '%'; decor.style.top = item.y + '%';
    byId('decor').append(decor);
  }
  if (!byId('room-zones').childElementCount) {
    for (const [index,zone] of state.zones.entries()) {
      const button = element('button',undefined,'room-object');
      button.type = 'button';
      button.dataset.zone = zone.id;
      button.setAttribute('aria-haspopup','dialog');
      button.append(element('span',zone.name,'map-label'));
      if (zone.id !== 'table') {
        const anchor = state.items.find(item => item.zone === zone.id);
        button.style.left = (anchor?.x ?? (index + 1) * 100 / (state.zones.length + 1)) + '%';
        button.style.top = (anchor?.y ?? 50) + '%';
      }
      button.onclick = () => {
        selectedZone = zone.id;
        previewItem = undefined;
        byId('catalog').replaceChildren();
        byId('catalog-dialog').dataset.zone = zone.id;
        renderCatalog(routeState,selectedZone);
        byId('room-wallet').open = false;
        byId('catalog-dialog').showModal();
      };
      byId('room-zones').append(button);
    }
  }
  if (byId('catalog-dialog').open) renderCatalog(state,selectedZone);
  if (state.finale.video !== lastVideo) {
    if (byId('video-dialog').open) byId('video-dialog').close();
    lastVideo = state.finale.video;
    byId('television').hidden = !lastVideo;
    byId('find-tv').hidden = !lastVideo;
  }
}
byId('television').onclick = () => {
  if (!lastVideo) return;
  byId('room-wallet').open = false;
  const video = element('video');
  video.controls = true;
  video.playsInline = true;
  video.src = lastVideo;
  byId('player').replaceChildren(video);
  byId('video-dialog').showModal();
  void video.play().catch(() => {});
};
byId('video-dialog').addEventListener('close',() => {
  byId('player').querySelector('video')?.pause();
  byId('player').replaceChildren();
});
byId('find-tv').onclick = () => byId('television').focus();
byId('find-tree').onclick = () => byId('room-tree').scrollIntoView({block:'center',inline:'center'});
const roomViewport = byId('room-viewport');
new ResizeObserver(() => {
  roomViewport.scrollTo(roomViewport.scrollWidth * .535 - roomViewport.clientWidth / 2,
    (roomViewport.scrollHeight - roomViewport.clientHeight) / 2);
}).observe(roomViewport);
const refresh = synchronize((state,continuous) => {
  byId('map-img').src = '/media/' + state.images.map;
  byId('room-img').src = '/media/' + state.images.apartment;
  renderBalances(state.teams);
  renderRoute(state,continuous);
  renderRoom(state);
  byId('call').replaceChildren();
  if (state.finale.call) {
    const call = element('a','Открыть общий звонок','button');
    call.href = state.finale.call; call.target = '_blank'; call.rel = 'noopener noreferrer';
    byId('call').append(call);
  }
});
