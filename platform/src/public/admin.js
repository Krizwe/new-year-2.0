'use strict';
const byId = id => document.getElementById(id);
let state, busy = false, clockOffset = 0, rideFrame;
let activePanel = 'route-panel';
const pendingKey = 'ny-pending-command:'+location.pathname;
let pending = JSON.parse(sessionStorage.getItem(pendingKey) || 'null');
let content = [], selectedField, contentRequest = 0;
const drafts = new Map();

function openPanel(id) {
  activePanel = id;
  for (const panel of document.querySelectorAll('.director-panel')) panel.hidden = panel.id !== id;
  for (const button of document.querySelectorAll('.section-tab')) {
    if (button.dataset.panel === id) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  window.scrollTo(0,0);
  if (id === 'journal-panel' && location.hash !== '#journal') history.replaceState(null,'','#journal');
  else if (id !== 'journal-panel' && location.hash === '#journal') history.replaceState(null,'',location.pathname+location.search);
  if (id === 'text-panel') void fetchContent();
  if (id === 'journal-panel') void loadJournal();
}

for (const button of document.querySelectorAll('[data-panel],[data-open-panel]')) {
  button.onclick = () => openPanel(button.dataset.panel || button.dataset.openPanel);
}
for (const button of document.querySelectorAll('[data-edit-field]')) {
  button.onclick = async () => {
    openPanel('text-panel');
    await fetchContent();
    byId('content-group').value = '';
    byId('content-search').value = '';
    selectField(button.dataset.editField);
    renderContentList();
  };
}

function options(select, rows) {
  const selected = select.value;
  select.replaceChildren(...rows.map(row => new Option(row.name,row.id)));
  if (rows.some(row => row.id === selected)) select.value = selected;
}
function filterItems() {
  const search = byId('item-search').value.trim().toLocaleLowerCase('ru');
  options(byId('buy').elements.namedItem('item'),state.items.filter(item =>
    (item.name+' '+item.category).toLocaleLowerCase('ru').includes(search)));
}
function purchase() {
  const item = state.items.find(i => i.id === byId('buy').elements.namedItem('item').value);
  if (!item) return null;
  const zone = state.zones.find(z => z.id === item.zone);
  const team = state.teams.find(t => t.id === zone.team);
  return {item,team};
}
function duration() {
  const form = byId('departure');
  return Number(form.elements.minutes.value)*60 + Number(form.elements.seconds.value);
}
function controls() {
  byId('retry').hidden = !pending || busy;
  if (!state) return;
  const locked = busy || Boolean(pending);
  const final = state.current === state.route.length-1;
  byId('departure').hidden = final || Boolean(state.travel);
  byId('ride-active').hidden = !state.travel;
  byId('arrival-hint').hidden = !final;
  byId('depart').disabled = locked || final || Boolean(state.travel) || duration()<1 || duration()>3600;
  byId('advance').disabled = locked || final || Boolean(state.travel);
  byId('finishTravel').disabled = locked || !state.travel;
  byId('credit').querySelector('button').disabled = locked;
  const selected = purchase();
  const buyButton = byId('buy').querySelector('button');
  if (selected) {
    const {item,team} = selected;
    const owned = state.purchased.includes(item.id);
    const remaining = team.balance - item.price;
    const occupied = state.items.some(other => other.zone === item.zone && other.slot === item.slot && state.purchased.includes(other.id));
    const treeLocked = item.zone === 'tree' && !state.treeReceived;
    const missing = (item.requires || []).filter(id=>!state.purchased.includes(id));
    byId('quote').textContent = team.name + ' · Цена ' + item.price + ' ❄ · ' +
      (owned ? 'Уже в квартире' : occupied ? 'Место занято' : treeLocked ? 'Сначала заберите ёлку' :
      missing.length ? 'Сначала приобретите: '+missing.map(id=>state.items.find(i=>i.id===id)?.name || id).join(', ') :
      remaining < 0 ? 'Не хватает ' + -remaining + ' ❄' : 'Останется ' + remaining + ' ❄');
    buyButton.disabled = locked || owned || occupied || remaining < 0 || treeLocked || Boolean(missing.length);
  } else {
    byId('quote').textContent = 'Товары не найдены.';
    buyButton.disabled = true;
  }
  for (const [id,opened,title,closed] of [
    ['openVideo',state.finale.video,'Поздравление открыто','Открыть поздравление'],
    ['openCall',state.finale.call,'Звонок открыт','Открыть общий звонок']
  ]) {
    byId(id).disabled = locked || !final || Boolean(opened);
    byId(id).textContent = opened ? title : closed;
  }
  updateEditorControls();
  journalControls();
  studioControls(locked);
}

function stopStatus(index) {
  if (index < state.current) return ['done','Пройдена'];
  if (index === state.current) return ['current',state.travel ? 'Автобус выехал' : 'Автобус здесь'];
  if (index === state.current+1) return ['next',state.travel ? 'В пути к станции' : 'Следующая'];
  return ['future','Ожидает'];
}
function renderRoute() {
  const stop = state.route[state.current];
  const next = state.route[state.current+1];
  byId('director-map-image').src = 'media/' + state.images.map;
  byId('from-name').textContent = stop.name;
  byId('to-name').textContent = next?.name || 'Финиш';
  byId('current').textContent = 'Сейчас: '+stop.name+(next ? '. Далее: '+next.name : '. Конец маршрута.');
  byId('sidebar-stop').textContent = stop.name;
  byId('sidebar-count').textContent = state.current+' из '+(state.route.length-1)+' переездов завершено';
  byId('route-count').textContent = state.current+' / '+(state.route.length-1)+' переездов';
  byId('route-status').dataset.moving = String(Boolean(state.travel));
  byId('route-status').textContent = state.travel ? uiText('map.onWay','В пути') : next ? 'На остановке' : 'Маршрут завершён';
  byId('gate-label').dataset.open = String(Boolean(state.travel));
  byId('gate-label').textContent = state.travel ? uiText('map.gateOpen','Проезд открыт') : next ? uiText('map.gateClosed','Проезд закрыт') : 'Финиш';
  placeBarrier(byId('director-barrier'),state);
  const markers = state.route.map((point,index) => {
    const marker = element('div',undefined,'director-marker');
    marker.dataset.status = stopStatus(index)[0];
    marker.style.left=point.x+'%'; marker.style.top=point.y+'%';
    marker.append(element('span',index === 0 ? '❄' : index === state.route.length-1 ? '★' : index,'marker-dot'),
      element('span',point.name,'marker-caption'));
    return marker;
  });
  byId('director-markers').replaceChildren(...markers);
  byId('route-list').replaceChildren(...state.route.map((point,index) => {
    const [status,label] = stopStatus(index);
    const item = element('li');
    item.dataset.status=status;
    const title = element('div',undefined,'route-step');
    title.append(element('b',index===0?'❄':index===state.route.length-1?'★':index),element('strong',point.name));
    item.append(title,element('small',label));
    return item;
  }));
  animateRide();
}
function animateRide() {
  cancelAnimationFrame(rideFrame);
  const bus = byId('director-bus');
  bus.hidden = false;
  function tick() {
    const point = ridePosition(state,Date.now()+clockOffset);
    bus.style.left = point.x+'%'; bus.style.top = point.y+'%';
    const offset = state.travel ? Math.max(0,1-5*point.progress) : 1;
    bus.style.transform = `translate(-${50+60*offset}%, -${55+50*offset}%) scaleX(${point.facing})`;
    bus.alt = 'Автобус: '+state.route[state.travel?.to ?? state.current].name;
    byId('sidebar-progress').style.width = (state.current+point.progress)/(state.route.length-1)*100+'%';
    if (!state.travel) return;
    const clock = formatRideTime(point.remaining);
    if (byId('ride-clock').textContent !== clock) byId('ride-clock').textContent = clock;
    byId('ride-progress').value = point.progress*100;
    const phase = point.opening?'Открываем шлагбаум':point.remaining?'Автобус едет по маршруту':'Ожидаем подтверждение прибытия';
    if (byId('ride-phase').textContent !== phase) byId('ride-phase').textContent = phase;
    if (!state.studio.paused && (point.opening || point.remaining)) rideFrame = requestAnimationFrame(tick);
  }
  tick();
}
function renderMoney(teams) {
  renderBalances(teams);
  byId('money-balances').replaceChildren(...teams.map(team => {
    const tile = element('div',undefined,'balance-tile');
    tile.append(element('span',team.name),element('strong',team.balance+' ❄'));
    return tile;
  }));
}

const refresh = synchronize(data => {
  const changed=state && data.generation!==state.generation;
  if (changed) {
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    if (pending && !busy) clearPending();
    drafts.clear();
    result('Загружена другая игра. Проверьте текущий этап.');
  }
  state = data;
  if (data.travel) clockOffset = data.travel.serverNow-Date.now();
  applyTextState(data);
  byId('live-badge').classList.add('online');
  byId('live-badge').lastChild.textContent = data.studio.rehearsal?' Репетиция':' В эфире';
  renderMoney(data.teams);
  options(byId('credit').elements.team,data.teams);
  filterItems();
  renderRoute();
  renderStudio(changed);
  controls();
  if (activePanel === 'text-panel') void fetchContent();
  if (activePanel === 'journal-panel') void loadJournal();
});
new MutationObserver(() => {
  if (!state) return;
  const online = !byId('connection').textContent;
  byId('live-badge').classList.toggle('online',online);
  byId('live-badge').lastChild.textContent = online ? (state.studio.rehearsal?' Репетиция':' В эфире') : ' Нет связи';
}).observe(byId('connection'),{childList:true,characterData:true,subtree:true});

function clearPending() {
  pending = null; sessionStorage.removeItem(pendingKey);
}
function result(message,error = false) {
  byId('result').textContent = message;
  byId('result').dataset.error = String(error);
}
async function submit(command) {
  if (busy || (pending && command) || (!command && !pending)) return false;
  if (!pending) {
    pending = {...(state.generation?{generation:state.generation}:{}),...command,requestId:crypto.randomUUID()};
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  }
  busy = true; controls();
  let succeeded = false;
  try {
    const reply = await fetch('api/admin/command',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(pending), signal:AbortSignal.timeout(10000)});
    if (reply.status === 401) { clearPending(); location.replace('login'); return false; }
    const response = await reply.json();
    if (!reply.ok) {
      if (reply.status < 500) clearPending();
      throw Error(response.error);
    }
    const finished = pending;
    if (finished.type === 'editText' && drafts.get(finished.field)?.value === finished.value) drafts.delete(finished.field);
    clearPending();
    result(finished.type === 'editText' ? 'Текст сохранён. Участники получат обновление.' :
      finished.type === 'depart' ? 'Шлагбаум открывается. Рейс запущен.' :
      finished.type === 'refundPurchase' ? 'Покупка отменена. Снежинки возвращены команде.' :
      finished.type === 'correctCredit' ? 'Начисление скорректировано. Баланс обновлён.' : 'Команда выполнена.');
    succeeded = true;
  } catch (error) {
    result(pending ? 'Ответ не получен. Повторите отправку той же команды.' : error.message,true);
  } finally {
    await refresh();
    if (activePanel === 'text-panel') await fetchContent();
    if (activePanel === 'journal-panel') await loadJournal();
    busy = false; controls();
  }
  return succeeded;
}
byId('departure').addEventListener('input',controls);
for (const button of document.querySelectorAll('[data-duration]')) {
  button.onclick = () => {
    byId('departure').elements.minutes.value = Math.floor(Number(button.dataset.duration)/60);
    byId('departure').elements.seconds.value = Number(button.dataset.duration)%60;
    controls();
  };
}
byId('departure').onsubmit = event => {
  event.preventDefault();
  void submit({type:'depart',version:state.version,seconds:duration()});
};
byId('advance').onclick = () => submit({type:'advance',version:state.version});
byId('finishTravel').onclick = () => submit({type:'finishTravel',version:state.version});
byId('credit').onsubmit = event => {
  event.preventDefault(); const form = event.currentTarget;
  void submit({type:'credit',team:form.elements.team.value,amount:Number(form.elements.amount.value)});
};
byId('item-search').oninput = () => {if (state) {filterItems();controls();}};
byId('buy').elements.namedItem('item').onchange = controls;
byId('buy').onsubmit = event => {
  event.preventDefault();
  const selected = purchase();
  if (selected) void submit({type:'buy',team:selected.team.id,item:selected.item.id});
};
byId('openVideo').onclick = () => submit({type:'openVideo'});
byId('openCall').onclick = () => submit({type:'openCall'});
byId('retry').onclick = () => submit();
byId('logout').onclick = async () => {
  try {
    const response = await fetch('api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if (!response.ok && response.status !== 401) throw Error();
    clearPending(); location.replace('login');
  } catch { result('Не удалось выйти. Проверьте соединение.',true); }
};

function renderContentList() {
  const group = byId('content-group').value;
  const search = byId('content-search').value.trim().toLocaleLowerCase('ru');
  const filtered = content.filter(field => (!group || field.group === group) &&
    (field.label+' '+field.group+' '+field.value).toLocaleLowerCase('ru').includes(search));
  byId('content-count').textContent = filtered.length+' из '+content.length+' текстов';
  const list = byId('content-list');
  const scroll = list.scrollTop;
  list.replaceChildren(...filtered.map(field => {
    const button = element('button');
    button.type = 'button';
    button.setAttribute('aria-pressed',String(field.id === selectedField));
    button.append(element('strong',field.label+(drafts.has(field.id)?' •':'')),
      element('small',drafts.get(field.id)?.value ?? field.value));
    button.onclick = () => {selectField(field.id);renderContentList();};
    return button;
  }));
  if (!filtered.length) list.append(element('p','Тексты не найдены.'));
  list.scrollTop = scroll;
}
function selectField(id) {
  const field = content.find(entry => entry.id === id);
  if (!field) return;
  selectedField = id;
  byId('content-form').hidden = false;
  byId('editor-title').textContent = field.label;
  byId('editor-group').textContent = field.group;
  const value = drafts.get(id)?.value ?? field.value;
  if (byId('content-value').value !== value) byId('content-value').value = value;
  byId('editor-original').textContent = field.original;
  updateEditorControls();
}
function updateEditorControls() {
  const field = content.find(entry => entry.id === selectedField);
  if (!field) return;
  const value = byId('content-value').value;
  const draft = drafts.get(field.id);
  byId('editor-length').textContent = value.length+' / 3000';
  byId('editor-status').textContent = draft && draft.previous !== field.value ? 'Изменено в другой сессии' :
    value !== field.value ? 'Есть несохранённые изменения' : 'Сохранено';
  byId('save-text').disabled = busy || Boolean(pending) || value === field.value || (!field.url && !value.trim());
  byId('reset-text').disabled = busy || value === field.original;
}
async function fetchContent() {
  const request = ++contentRequest;
  try {
    const reply = await fetch('api/admin/content',{cache:'no-store',signal:AbortSignal.timeout(6000)});
    if (reply.status === 401) {location.replace('login');return;}
    if (!reply.ok) throw Error();
    const fields = await reply.json();
    if (request !== contentRequest) return;
    content = fields;
    const groups = [...new Set(content.map(field=>field.group))];
    const group = byId('content-group').value;
    byId('content-group').replaceChildren(new Option('Все разделы',''),...groups.map(name=>new Option(name,name)));
    if (groups.includes(group)) byId('content-group').value=group;
    if (selectedField) selectField(selectedField);
    else if (content.length) selectField(content[0].id);
    renderContentList();
  } catch { result('Не удалось загрузить список текстов.',true); }
}
byId('content-group').onchange = renderContentList;
byId('content-search').oninput = renderContentList;
byId('content-value').oninput = () => {
  const field = content.find(entry => entry.id === selectedField);
  if (!field) return;
  const value = byId('content-value').value;
  if (value === field.value) drafts.delete(field.id);
  else drafts.set(field.id,{value,previous:drafts.get(field.id)?.previous ?? field.value});
  updateEditorControls();
};
byId('reset-text').onclick = () => {
  const field = content.find(entry=>entry.id===selectedField);
  byId('content-value').value=field.original;
  byId('content-value').dispatchEvent(new Event('input'));
};
byId('content-form').onsubmit = event => {
  event.preventDefault();
  const field = content.find(entry=>entry.id===selectedField);
  const draft = drafts.get(field.id);
  void submit({type:'editText',field:field.id,value:byId('content-value').value,previous:draft?.previous ?? field.value});
};
initializeJournal();
if (location.hash === '#journal') openPanel('journal-panel');
window.addEventListener('hashchange',()=>{if (location.hash === '#journal') openPanel('journal-panel');});
if (pending) result('Предыдущая команда ожидает подтверждения. Повторите отправку.');
controls();
