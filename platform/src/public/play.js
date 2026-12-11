'use strict';
const byId = id => document.getElementById(id);
if (location.protocol === 'file:') {
  for (const link of document.querySelectorAll('a[href="/admin"]')) link.href = 'http://localhost:3000/admin';
}
function navigate(event) {
  const room = location.hash === '#room';
  const home = !room && location.hash !== '#map';
  byId('home').hidden = !home;
  byId('journey').hidden = home;
  byId('map').hidden = room;
  byId('room').hidden = !room;
  for (const [id,active] of [['map-tab',!room],['room-tab',room]]) {
    if (active) byId(id).setAttribute('aria-current','page');
    else byId(id).removeAttribute('aria-current');
  }
  if (event) {
    const section = home ? 'home' : room ? 'room' : 'map';
    byId(section).querySelector('h1').focus({preventScroll:true});
    window.scrollTo(0,0);
  }
}
window.addEventListener('hashchange',navigate);
navigate();

let lastVideo;
synchronize(state => {
  byId('map-img').src = '/media/' + state.images.map;
  byId('room-img').src = '/media/' + state.images.apartment;
  renderBalances(state.teams);
  const stop = state.route[state.current];
  const bus = byId('bus');
  bus.style.left = stop.x + '%'; bus.style.top = stop.y + '%';
  bus.setAttribute('aria-label','Автобус: ' + stop.name);
  bus.hidden = false;
  byId('current').textContent = stop.name;
  byId('stops').replaceChildren(...state.route.map((s,index) => {
    const li = element('li',s.name);
    if (index === state.current) li.setAttribute('aria-current','step');
    return li;
  }));
  byId('dialogue').replaceChildren(...stop.dialogue.map(line => element('p',line)));
  if (stop.task) {
    byId('dialogue').append(element('h3','Задание'),element('p',stop.task.text));
    if (stop.task.url) {
      const link = element('a','Открыть задание'); link.href = stop.task.url;
      byId('dialogue').append(link);
    }
  }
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
