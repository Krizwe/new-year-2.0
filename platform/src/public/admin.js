'use strict';
const byId = id => document.getElementById(id);
let state, busy = false;
const pendingKey = 'ny-pending-command';
let pending = JSON.parse(sessionStorage.getItem(pendingKey) || 'null');
function options(select, rows) {
  const selected = select.value;
  select.replaceChildren(...rows.map(row => new Option(row.name,row.id)));
  if (rows.some(row => row.id === selected)) select.value = selected;
}
function purchase() {
  const item = state.items.find(i => i.id === byId('buy').elements.namedItem('item').value);
  const zone = state.zones.find(z => z.id === item.zone);
  const team = state.teams.find(t => t.id === zone.team);
  return {item,team};
}
function controls() {
  byId('retry').hidden = !pending || busy;
  if (!state) return;
  const locked = busy || Boolean(pending);
  const final = state.current === state.route.length-1;
  byId('advance').disabled = locked || final;
  byId('credit').querySelector('button').disabled = locked;
  const {item,team} = purchase();
  const owned = state.purchased.includes(item.id);
  const remaining = team.balance - item.price;
  byId('quote').textContent = team.name + ' · Цена ' + item.price + ' ❄ · ' +
    (owned ? 'Уже в квартире' : remaining < 0 ? 'Не хватает ' + -remaining + ' ❄' : 'Останется ' + remaining + ' ❄');
  byId('buy').querySelector('button').disabled = locked || owned || remaining < 0;
  for (const [id,opened,title] of [['openVideo',state.finale.video,'Поздравление открыто'],['openCall',state.finale.call,'Звонок открыт']]) {
    byId(id).disabled = locked || !final || Boolean(opened);
    if (opened) byId(id).textContent = title;
  }
}
const refresh = synchronize(data => {
  state = data;
  renderBalances(data.teams);
  options(byId('credit').elements.team,data.teams);
  options(byId('buy').elements.namedItem('item'),data.items);
  byId('current').textContent = 'Сейчас: ' + data.route[data.current].name +
    (data.route[data.current+1] ? '. Далее: ' + data.route[data.current+1].name : '. Конец маршрута.');
  controls();
});
byId('buy').elements.namedItem('item').addEventListener('change',controls);
function clearPending() {
  pending = null; sessionStorage.removeItem(pendingKey);
}
async function submit(command) {
  if (busy || (!command && !pending)) return;
  if (!pending) {
    pending = {...command,requestId:crypto.randomUUID()};
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  }
  busy = true; controls();
  try {
    const reply = await fetch('/api/admin/command',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(pending), signal:AbortSignal.timeout(10000)});
    if (reply.status === 401) { clearPending(); location.replace('/login'); return; }
    const result = await reply.json();
    if (!reply.ok) {
      if (reply.status < 500) clearPending();
      throw Error(result.error);
    }
    clearPending();
    byId('result').textContent = 'Команда выполнена.';
  } catch (error) {
    byId('result').textContent = pending ? 'Ответ не получен. Повторите отправку той же команды.' : error.message;
  } finally {
    await refresh(); busy = false; controls();
  }
}
byId('advance').onclick = () => submit({type:'advance',version:state.version});
byId('credit').onsubmit = e => {
  e.preventDefault(); const form = e.currentTarget;
  void submit({type:'credit',team:form.elements.team.value,amount:Number(form.elements.amount.value)});
};
byId('buy').onsubmit = e => {
  e.preventDefault(); const {item,team} = purchase();
  void submit({type:'buy',team:team.id,item:item.id});
};
byId('openVideo').onclick = () => submit({type:'openVideo'});
byId('openCall').onclick = () => submit({type:'openCall'});
byId('retry').onclick = () => submit();
byId('logout').onclick = async () => {
  try {
    const result = await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if (!result.ok && result.status !== 401) throw Error();
    clearPending(); location.replace('/login');
  } catch { byId('result').textContent = 'Не удалось выйти. Проверьте соединение.'; }
};
if (pending) byId('result').textContent = 'Предыдущая команда ожидает подтверждения. Повторите отправку.';
controls();
