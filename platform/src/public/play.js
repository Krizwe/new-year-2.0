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
  byId('journey').hidden = !room;
  byId('map').hidden = !map;
  byId('map-wallet').open = false;
  if (byId('stop-dialog').open) byId('stop-dialog').close();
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
const mapViewport = byId('map-viewport');
let dragOrigin;
mapViewport.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('button')) return;
  dragOrigin = {x: event.clientX, y: event.clientY, left: mapViewport.scrollLeft, top: mapViewport.scrollTop};
  mapViewport.setPointerCapture(event.pointerId);
});
mapViewport.addEventListener('pointermove', event => {
  if (dragOrigin) mapViewport.scrollTo(dragOrigin.left + dragOrigin.x - event.clientX,
    dragOrigin.top + dragOrigin.y - event.clientY);
});
mapViewport.addEventListener('lostpointercapture', () => { dragOrigin = undefined; });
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
synchronize(state => {
  byId('map-img').src = '/media/' + state.images.map;
  byId('room-img').src = '/media/' + state.images.apartment;
  renderBalances(state.teams);
  renderRoute(state);
  byId('catalog').replaceChildren();
  byId('decor').replaceChildren();
  for (const zone of state.zones) {
    byId('catalog').append(element('h2',zone.name));
    for (const item of state.items.filter(i => i.zone === zone.id)) {
      const bought = state.purchased.includes(item.id);
      const row = element('div',undefined,'item');
      row.append(element('span',item.name),element('strong',bought ? 'В квартире' : item.price + ' ❄'));
      byId('catalog').append(row);
      if (bought) {
        const decor = element('span',item.decoration,'decoration');
        decor.setAttribute('role','img'); decor.setAttribute('aria-label',item.name);
        decor.style.left = item.x + '%'; decor.style.top = item.y + '%';
        byId('decor').append(decor);
      }
    }
  }
  if (state.finale.video !== lastVideo) {
    lastVideo = state.finale.video;
    byId('player').replaceChildren();
    if (lastVideo) {
      const player = element('video');
      player.src = lastVideo; player.controls = true; player.playsInline = true; player.preload = 'metadata';
      byId('player').append(player);
    }
    byId('finale').hidden = !lastVideo;
  }
  byId('call').replaceChildren();
  if (state.finale.call) {
    const call = element('a','Открыть общий звонок','button');
    call.href = state.finale.call; call.target = '_blank'; call.rel = 'noopener noreferrer';
    byId('call').append(call);
  }
});
