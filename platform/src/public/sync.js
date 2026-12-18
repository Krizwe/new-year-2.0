'use strict';
let timeCorrection=0;
function gameTime(state) {return state.studio?.paused || Date.now()+timeCorrection;}
function contestTime(state) {
  const timer=state.studio?.timer;
  return timer?Math.max(0,Math.ceil((timer.left??(timer.until-gameTime(state)))/1000)):0;
}
function synchronize(render) {
  const status = document.getElementById('connection');
  let timer, busy = false, again = false, delay = 3000, version;
  let continuous = false;
  async function refresh() {
    clearTimeout(timer);
    if (busy) { again = true; return; }
    busy = true;
    try {
      const reply = await fetch('api/state', {cache:'no-store', signal:AbortSignal.timeout(6000)});
      if (!reply.ok) throw Error();
      const state = await reply.json();
      const stamp=Number(reply.headers.get('X-Game-Time'));
      if (stamp) timeCorrection=stamp-Date.now();
      if (version !== state.version) { render(state,continuous); version = state.version; }
      continuous = !document.hidden;
      status.textContent = '';
      delay = state.travel || location.hash === '#map' ? 1000 : 3000;
    } catch {
      continuous = false;
      status.textContent = uiText('status.offline','Нет связи с сервером. Пробуем подключиться снова…');
      delay = Math.min(delay * 2, 30000);
    } finally {
      busy = false;
      timer = setTimeout(refresh,again ? 0 : delay + Math.random()*400 - 200);
      again = false;
    }
  }
  if (location.protocol === 'file:') {
    status.textContent = uiText('status.preview','Предпросмотр иллюстраций. Для игры и командных балансов откройте приложение через локальный сервер.');
    return () => {};
  }
  document.addEventListener('visibilitychange', () => {
    continuous = false;
    if (!document.hidden) refresh();
  });
  window.addEventListener('offline', () => { continuous = false; });
  window.addEventListener('focus', refresh);
  window.addEventListener('online', refresh);
  void refresh();
  return refresh;
}
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function renderBalances(teams) {
  document.getElementById('balances').replaceChildren(...teams.map(team => {
    const row = element('li');
    row.append(element('span',team.name),element('strong',team.balance + ' ❄'));
    return row;
  }));
}
