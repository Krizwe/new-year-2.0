'use strict';
const byId = id => document.getElementById(id);
if (location.protocol === 'file:') {
  for (const link of document.querySelectorAll('a[href="/admin"]')) link.href = 'http://localhost:3000/admin';
}
let routeState;
function centerOnCurrent() {
  if (!routeState || byId('map').hidden) return;
  const viewport = byId('map-viewport');
  const stop = routeState.route[routeState.current];
  const xs = routeState.route.map(point => viewport.scrollWidth * point.x / 100);
  const left = Math.min(...xs), right = Math.max(...xs);
  const centerX = right - left + 160 <= viewport.clientWidth
    ? (left + right) / 2 : viewport.scrollWidth * stop.x / 100;
  viewport.scrollTo(centerX - viewport.clientWidth / 2,
    viewport.scrollHeight * stop.y / 100 - viewport.clientHeight / 2);
}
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
  if (map) centerOnCurrent();
  if (event) {
    const section = home ? 'home' : room ? 'room' : 'map';
    byId(section).querySelector('h1').focus({preventScroll:true});
    window.scrollTo(0,0);
  }
}
window.addEventListener('hashchange',navigate);
navigate();

let lastVideo;
function openStop(stop) {
  byId('map-wallet').open = false;
  byId('stop-name').textContent = stop.name;
  byId('dialogue').replaceChildren(...stop.dialogue.map(line => element('p',line)));
  if (stop.task) {
    byId('dialogue').append(element('h3','Задание'),element('p',stop.task.text));
    if (stop.task.url) {
      const link = element('a','Открыть задание'); link.href = stop.task.url;
      byId('dialogue').append(link);
    }
  }
  byId('stop-dialog').showModal();
}
byId('show-current').onclick = centerOnCurrent;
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
function renderRoute(state) {
  const moved = routeState?.current !== state.current;
  routeState = state;
  if (!moved) return;
  const stop = state.route[state.current];
  const bus = byId('bus');
  bus.style.left = stop.x + '%';
  bus.style.top = stop.y + '%';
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
    marker.onclick = () => openStop(point);
    return marker;
  }));
  centerOnCurrent();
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
const roomViewport = byId('room-viewport');
new ResizeObserver(() => {
  roomViewport.scrollTo(roomViewport.scrollWidth * .535 - roomViewport.clientWidth / 2,
    (roomViewport.scrollHeight - roomViewport.clientHeight) / 2);
}).observe(roomViewport);
synchronize(state => {
  byId('map-img').src = '/media/' + state.images.map;
  byId('room-img').src = '/media/' + state.images.apartment;
  renderBalances(state.teams);
  renderRoute(state);
  renderRoom(state);
  byId('call').replaceChildren();
  if (state.finale.call) {
    const call = element('a','Открыть общий звонок','button');
    call.href = state.finale.call; call.target = '_blank'; call.rel = 'noopener noreferrer';
    byId('call').append(call);
  }
});
