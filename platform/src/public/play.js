'use strict';
const byId = id => document.getElementById(id);
if (location.protocol === 'file:') {
  for (const link of document.querySelectorAll('a[href="admin"]')) link.href = 'http://localhost:3000/admin';
}
let routeState;
let tripFrame;
let clockOffset = 0;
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
  if (routeState) centerMap(ridePosition(routeState,Date.now()+clockOffset));
}
function parkBus() {
  cancelAnimationFrame(tripFrame);
  if (!routeState) return;
  if (routeState.travel) return animateTravel();
  byId('map-trip-status').hidden = true;
  const stop = routeState.route[routeState.current];
  byId('bus').style.removeProperty('transform');
  byId('bus').style.left = stop.x + '%';
  byId('bus').style.top = stop.y + '%';
  centerOnCurrent();
}
document.addEventListener('visibilitychange', parkBus);
function moveBus(point,parked = 0) {
  const bus = byId('bus');
  bus.style.transform = `translate(-${50+60*parked}%, calc(-${50+50*parked}% - ${6*parked}px)) scaleX(${point.facing})`;
  bus.style.left = point.x + '%';
  bus.style.top = point.y + '%';
  centerMap(point);
}

function animateTravel() {
  cancelAnimationFrame(tripFrame);
  if (!routeState.travel) return parkBus();
  const ticket = byId('map-trip-status');
  ticket.hidden = false;
  function frame() {
    const point = ridePosition(routeState,Date.now()+clockOffset);
    const destination = routeState.route[routeState.travel.to];
    const label = point.opening ? uiText('map.opening','Шлагбаум открывается') :
      point.remaining ? uiText('map.to','До станции') + ' «' + destination.name + '»' : uiText('map.arriving','Прибываем…');
    if (byId('map-trip-caption').textContent !== label) byId('map-trip-caption').textContent = label;
    const time = formatRideTime(point.remaining);
    if (byId('map-trip-time').textContent !== time) byId('map-trip-time').textContent = time;
    moveBus(point,Math.max(0,1-5*point.progress));
    if (!routeState.studio?.paused && (point.remaining || point.opening)) tripFrame = requestAnimationFrame(frame);
  }
  frame();
}

function drive(from,to) {
  cancelAnimationFrame(tripFrame);
  const start = performance.now();
  function frame(now) {
    const t = Math.max(0,(now-start)/1800);
    if (t >= 1) return parkBus();
    const point = positionAlongRoute(from,to,t*t*(3-2*t));
    moveBus(point,Math.max(0,1-5*Math.min(t,1-t)));
    tripFrame = requestAnimationFrame(frame);
  }
  tripFrame = requestAnimationFrame(frame);
}
let instructionsSeen = false;
function showInstructions() {
  byId('map-wallet').open = false;
  byId('instructions').showModal();
  byId('instructions').scrollTop = 0;
  instructionsSeen = true;
  try { localStorage.setItem('ny-instructions:'+location.pathname+':'+(routeState?.generation??0),'seen'); } catch {}
}
byId('help').onclick = showInstructions;
function placeConnectionStatus() {
  const host = document.querySelector('#catalog-dialog[open] .order-note, #stop-dialog[open] section')
    || byId(document.querySelector('main:not([hidden])').id + '-status');
  host.append(byId('connection'));
}
for (const dialog of [byId('catalog-dialog'),byId('stop-dialog')]) {
  dialog.addEventListener('close',placeConnectionStatus);
}
function navigate(event) {
  const room = location.hash === '#room';
  const map = location.hash === '#map';
  const home = !room && !map;
  // The postcard shows the same installed scene as the apartment, without the controls.
  const sceneHost = home ? byId('room-preview') : byId('room-zones').parentElement;
  sceneHost.prepend(byId('room-scene'));
  byId('home').hidden = !home;
  byId('room').hidden = !room;
  byId('map').hidden = !map;
  byId('map-wallet').open = false;
  byId('room-wallet').open = false;
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  const prefix = map ? 'map-' : 'room-';
  byId(prefix + 'balances').append(byId('balances'));
  byId(prefix + 'call').append(byId('call'));
  placeConnectionStatus();
  parkBus();
  if (event) {
    const section = home ? 'home' : room ? 'room' : 'map';
    byId(section).querySelector('h1').focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  if (map && routeState) {
    try { instructionsSeen ||= localStorage.getItem('ny-instructions:'+location.pathname+':'+(routeState?.generation??0)) === 'seen'; } catch {}
    if (!instructionsSeen) showInstructions();
  }
}
window.addEventListener('hashchange',navigate);
navigate();

let lastVideo;
let reading, line;
async function collectTree() {
  try {
    const reply = await fetch('api/start',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({generation:routeState.generation}),signal:AbortSignal.timeout(6000)});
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
  byId('next-line').hidden = task || (!stop.task && line === stop.dialogue.length-1);
  byId('next-line').textContent = line === stop.dialogue.length-1 ? uiText('story.taskButton','К заданию') : uiText('story.next','Далее');
  if (!task) {
    byId('dialogue').replaceChildren(element('p',stop.dialogue[line]));
    return;
  }
  const card = element('div',undefined,'story-task');
  card.append(element('h3',past ? uiText('story.past','Прошедшее задание') : uiText('story.task','Задание')),element('p',stop.task.text));
  if (stop.task.url) {
    const link = element('a',uiText('story.openTask','Открыть задание'));
    link.href = stop.task.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    card.append(link);
  }
  byId('dialogue').replaceChildren(card);
}
const citySpeakers = new Map([
  ['queen','Снежная королева'], ['cub','Умка'], ['skater','Волк'], ['nutcracker','Щелкунчик']
]);
function openStop(index) {
  reading = index;
  line = 0;
  const stop = routeState.route[index];
  byId('map-wallet').open = false;
  const speaker = citySpeakers.get(stop.portrait);
  const dialog = byId('stop-dialog');
  if (index === 0) dialog.dataset.scene = 'start';
  else if (speaker) dialog.dataset.scene = stop.portrait;
  else delete dialog.dataset.scene;
  byId('stop-name').textContent = stop.speaker || speaker || stop.name;
  dialog.querySelector('.quiet').textContent = dialog.dataset.scene ? uiText('story.back','← К карте') : uiText('story.close','Закрыть');
  byId('portrait').dataset.guide = stop.portrait || 'bus';
  byId('start-error').hidden = true;
  renderStory();
  if (!dialog.open) {
    dialog.showModal();
    placeConnectionStatus();
  }
  byId('next-line').focus();
  if (!index && !routeState.treeReceived) void collectTree();
}
byId('next-line').onclick = () => {
  line++;
  renderStory();
  if (byId('next-line').hidden) byId('stop-dialog').querySelector('a, .quiet').focus();
};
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
  const previousState = routeState;
  const previous = previousState?.current;
  if (state.travel) clockOffset = state.travel.serverNow-Date.now();
  routeState = state;
  if (state.treeReceived) byId('start-error').hidden = true;
  const stop = state.route[state.current];
  const bus = byId('bus');
  bus.alt = uiText('map.bus','Автобус') + ': ' + (state.travel ? state.route[state.travel.to].name : stop.name);
  bus.hidden = false;
  byId('show-current').hidden = false;
  const stops = byId('stops');
  // Keep the opener in the DOM so a dialogue can return focus after the bus moves.
  if (!stops.childElementCount) stops.append(...state.route.map((point,index) => {
    const marker = element('button',undefined,'map-marker');
    marker.type = 'button';
    marker.style.left = point.x + '%';
    marker.style.top = point.y + '%';
    marker.dataset.stop = point.id;
    const flag = element('span',undefined,'map-flag');
    flag.dataset.number = index === 0 ? '❄' : index === state.route.length-1 ? '★' : String(index);
    flag.setAttribute('aria-hidden','true');
    const label = element('span',point.name,'map-label');
    marker.append(flag,label);
    marker.onclick = () => openStop(index);
    return marker;
  }));
  for (const [index,marker] of Array.from(stops.children).entries()) {
    marker.disabled = index > state.current;
    const label = marker.querySelector('.map-label');
    label.textContent = state.route[index].name;
    if (index === state.current) {
      marker.setAttribute('aria-current','step');
      label.id = 'current';
    } else {
      marker.removeAttribute('aria-current');
      label.removeAttribute('id');
    }
  }
  if (byId('stop-dialog').open) {
    const openStop = state.route[reading];
    byId('stop-name').textContent = openStop.speaker || citySpeakers.get(openStop.portrait) || openStop.name;
    const dialog = byId('stop-dialog');
    dialog.querySelector('.quiet').textContent = dialog.dataset.scene ? uiText('story.back','← К карте') : uiText('story.close','Закрыть');
    if (JSON.stringify(previousState?.route[reading]) !== JSON.stringify(openStop) ||
        JSON.stringify(previousState?.texts) !== JSON.stringify(state.texts)) renderStory();
    const taskHeading = byId('dialogue').querySelector('h3');
    if (taskHeading && reading < state.current) taskHeading.textContent = uiText('story.past','Прошедшее задание');
  }
  placeBarrier(byId('map-barrier'),state);
  if (state.travel) animateTravel();
  else if (!previousState?.travel && continuous && previous + 1 === state.current && !document.hidden && !byId('map').hidden &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches) drive(state.route[previous],stop);
  else if (previous !== state.current || previousState?.travel) parkBus();
}

let selectedZone, category;
const preview = new Map();
const shelf = byId('catalog-dialog');

function openCatalog(zone) {
  selectedZone = zone.id;
  preview.clear();
  shelf.dataset.zone = zone.id;
  byId('room-wallet').open = false;
  byId('catalog-wallet').open = false;
  byId('zone-name').textContent = zone.name;
  const choices = routeState.items.filter(item => item.zone === zone.id);
  renderCategories(choices,true);
  renderCatalog(routeState);
  shelf.showModal();
  placeConnectionStatus();
  byId('categories').scrollTop = byId('catalog').scrollTop = 0;
}
function renderCategories(choices,reset = false) {
  const categories = [...new Set(choices.map(item => item.category))];
  const previous = Array.from(byId('categories').children,tab=>tab.dataset.name);
  if (!reset && JSON.stringify(previous) === JSON.stringify(categories)) return;
  const index = reset ? 0 : Math.max(0,previous.indexOf(category));
  category = categories[index] || categories[0];
  byId('categories').replaceChildren(...categories.map(name => {
    const tab = element('button');
    tab.type = 'button';
    tab.dataset.name = name;
    tab.append(itemArt(choices.find(item => item.category === name),'icon'),element('span',name));
    tab.onclick = () => {
      category = name;
      byId('catalog').replaceChildren();
      renderCatalog(routeState);
      byId('catalog').scrollTop = 0;
      tab.scrollIntoView({block:'nearest'});
    };
    return tab;
  }));
  byId('catalog').replaceChildren();
}
function renderCatalog(state) {
  const focused = document.activeElement;
  const zone = state.zones.find(z => z.id === selectedZone);
  const items = state.items.filter(i => i.zone === zone.id);
  byId('zone-name').textContent = zone.name;
  renderCategories(items);
  const bought = new Set(state.purchased);
  const occupied = new Set(items.filter(i => bought.has(i.id)).map(i => i.slot));
  for (const slot of occupied) preview.delete(slot);
  const balance = state.teams.find(t => t.id === zone.team).balance;
  byId('zone-balance').textContent = balance + ' ❄';
  byId('all-balances').replaceChildren(...Array.from(byId('balances').children,li => li.cloneNode(true)));
  const options = items.filter(i => i.category === category);
  const single = options.length > 1 && options.every(i => i.slot === options[0].slot);
  byId('rule').textContent = single ? uiText('catalog.one','Только один вариант') : uiText('catalog.many','Можно выбрать несколько');
  for (const button of byId('categories').children) {
    button.setAttribute('aria-pressed',String(button.dataset.name === category));
  }
  const catalog = byId('catalog');
  for (const item of options) {
    const owned = bought.has(item.id);
    const locked = occupied.has(item.slot);
    const chosen = preview.get(item.slot) === item.id;
    let card = catalog.querySelector('[data-item="' + item.id + '"]');
    if (!card) {
      card = element('button',undefined,'product-card');
      card.type = 'button';
      card.dataset.item = item.id;
      const info = element('span',undefined,'product-info');
      info.append(element('strong',item.name),element('span',item.price + ' ❄','product-price'),
        element('small',undefined,'product-status'));
      card.append(itemArt(item,'icon'),info);
      card.onclick = () => {
        if (preview.get(item.slot) === item.id) preview.delete(item.slot);
        else preview.set(item.slot,item.id);
        renderCatalog(routeState);
        card.scrollIntoView({block:'nearest'});
      };
      catalog.append(card);
    }
    card.querySelector('.product-info strong').textContent = item.name;
    card.disabled = locked;
    card.setAttribute('aria-pressed',String(chosen || owned));
    card.querySelector('.product-status').textContent = owned ? uiText('catalog.owned','✓ В квартире') : locked ? uiText('catalog.locked','Место занято') :
      chosen ? uiText('catalog.unpreview','Убрать из просмотра') : uiText('catalog.preview','Примерить');
  }
  const displayed = items.filter(i => bought.has(i.id) || preview.get(i.slot) === i.id);
  const detail = byId('detail-decor');
  detail.replaceChildren(...displayed.map(item=>itemArt(item,'detail-item')));
  if (!detail.querySelector('.drapes')) {
    // Other close-ups show the edge of the installed curtains, never a pending preview.
    const installed = state.items.find(item => bought.has(item.id) && item.decoration.startsWith('curtains:'));
    detail.append(installed ? itemArt(installed,'backdrop-curtain') : defaultCurtains());
  }
  byId('reset-preview').hidden = !preview.size;
  if ((focused === byId('reset-preview') && focused.hidden) || (catalog.contains(focused) && focused.disabled)) {
    byId('categories').querySelector('[aria-pressed="true"]').focus();
  }
}
byId('reset-preview').onclick = () => { preview.clear(); renderCatalog(routeState); };

function defaultCurtains() {
  const curtains = element('span',undefined,'drapes tulle');
  curtains.setAttribute('aria-hidden','true');
  return curtains;
}

function renderRoom(state) {
  byId('room-tree').hidden = !state.treeReceived;
  byId('find-tree').hidden = !state.treeReceived;
  const layers = [];
  for (const zone of state.zones) {
    if (zone.id === 'tree' && !state.treeReceived) continue;
    const layer = element('div',undefined,'room-layer');
    layer.dataset.zone = zone.id;
    for (const item of state.items.filter(i => i.zone === zone.id && state.purchased.includes(i.id))) {
      layer.append(itemArt(item,'decoration'));
    }
    if (zone.id === 'window' && !layer.querySelector('.drapes')) layer.append(defaultCurtains());
    layers.push(layer);
    let button = byId('room-zones').querySelector('[data-zone="' + zone.id + '"]');
    if (!button) {
      button = element('button',undefined,'room-object');
      button.type = 'button';
      button.dataset.zone = zone.id;
      button.setAttribute('aria-haspopup','dialog');
      button.append(element('span',zone.name,'map-label'));
      button.onclick = () => openCatalog(routeState.zones.find(current => current.id === zone.id));
      byId('room-zones').append(button);
    }
    button.querySelector('.map-label').textContent = zone.name;
  }
  byId('decor').replaceChildren(...layers);
  byId('room-zones').hidden = state.studio?.shop===false;
  if (state.studio?.shop===false && shelf.open) shelf.close();
  if (shelf.open) renderCatalog(state);
  if (state.finale.video !== lastVideo) {
    if (byId('video-dialog').open) byId('video-dialog').close();
    lastVideo = state.finale.video;
    byId('television').hidden = !lastVideo;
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
byId('find-tv').hidden = false;
byId('find-tv').onclick = () => {
  const target = lastVideo ? byId('television') : byId('room-zones').querySelector('[data-zone="tv"]');
  target?.scrollIntoView({block:'center',inline:'center'});
  target?.focus({preventScroll:true});
};
byId('find-tree').onclick = () => byId('room-tree').scrollIntoView({block:'center',inline:'center'});
const roomViewport = byId('room-viewport');
new ResizeObserver(() => {
  roomViewport.scrollTo(roomViewport.scrollWidth * .535 - roomViewport.clientWidth / 2,
    (roomViewport.scrollHeight - roomViewport.clientHeight) / 2);
}).observe(roomViewport);
const refresh = synchronize((state,continuous) => {
  if (routeState && state.generation!==routeState.generation) {
    for (const modal of document.querySelectorAll('dialog[open]')) modal.close();
    preview.clear();
    instructionsSeen=false;
    byId('room-zones').replaceChildren();
    history.replaceState(null,'',location.pathname);
    navigate();
  }
  if (reading>state.current && byId('stop-dialog').open) byId('stop-dialog').close();
  applyTextState(state);
  byId('map-img').src = 'media/' + state.images.map;
  byId('room-img').src = 'media/' + state.images.apartment;
  renderBalances(state.teams);
  const firstView=!routeState;
  renderRoute(state,continuous);
  if(firstView && location.hash==='#map') navigate();
  renderRoom(state);
  if (state.studio) broadcast(state);
  const call = byId('call');
  if (!state.finale.call) call.replaceChildren();
  else {
    let link = call.firstElementChild;
    if (!link) {
      link = element('a',undefined,'button');
      link.append(element('span'),element('span',undefined,'short-call'));
      link.target = '_blank'; link.rel = 'noopener noreferrer';
      call.append(link);
    }
    link.children[0].textContent = uiText('final.call','Открыть общий звонок');
    link.children[1].textContent = uiText('final.callShort','Звонок');
    link.setAttribute('aria-label',uiText('final.call','Открыть общий звонок'));
    link.href = state.finale.call;
  }
});
