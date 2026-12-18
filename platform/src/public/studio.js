'use strict';
let dashboard, refreshNumber=0, planDirty=false, planVersion, shownPlan, pauseDirty=false;
const checklist=['Объяснить правила','Запустить конкурс','Подвести итоги','Начислить снежинки','Отправить автобус дальше'];
const templates=[
  ['На карту','Все возвращаемся на карту! Автобус готов к отправлению.','map'],
  ['В квартиру','Пора собраться в квартире и подготовиться к празднику!','room'],
  ['Осталась минута','До окончания конкурса осталась одна минута!',''],
  ['Для капитанов','Капитаны, приготовьтесь передать ответы.',''],
  ['Магазин','Магазин открыт! Загляните в квартиру и выберите украшения.','room'],
  ['Финал','Пора включать телевизор! Встречаемся в гостиной.','room'],
  ['Своё сообщение','','']
];
const action=(type,params={})=>submit({type,version:state.version,...params});
const click=(id,fn)=>byId(id).onclick=()=>{if(state&&!busy&&!pending) fn();};
function controlButton(text,fn) {
  const button=element('button',text,'secondary-action');
  button.type='button';
  button.onclick=fn;
  return button;
}
function confirmAction(title,note,command,word='') {
  const payload={version:state.version,generation:state.generation,...command};
  byId('decision-title').textContent=title;
  byId('consequences').textContent=(state.studio.rehearsal?'Репетиция. ':'Прямой эфир. ')+note;
  byId('phrase-label').hidden=!word;
  byId('phrase').textContent='Для подтверждения введите «'+word+'»';
  const field=byId('verify-word');
  field.value='';
  byId('approve').disabled=!!word;
  field.oninput=()=>byId('approve').disabled=field.value.trim()!==word;
  byId('verify').onsubmit=e=>{
    e.preventDefault();
    if (word && word!==field.value.trim()) return;
    byId('decision').close();
    void submit({...payload,confirmation:word});
  };
  byId('decision').showModal();
  (word?field:byId('decline')).focus();
}
byId('decline').onclick=()=>byId('decision').close();
click('reset-game',()=>confirmAction('Начать новую игру?',
  'Все вернутся на главную. Балансы и покупки обнулятся, остановки, финал и магазин закроются. Сохраним архив, тексты и сценарий.',
  {type:'resetGame'},'ПЕРЕЗАПУСК'));
click('back',()=>confirmAction('Вернуть автобус?', 'Вернёмся на остановку «'+byId('back-stop').selectedOptions[0].text+'». Сохраним декор и балансы.',
  {type:'back',index:Number(byId('back-stop').value)}));
click('checkpoint',async()=>{if(await action('checkpoint',{label:byId('save-label').value}))byId('save-label').value='';});
click('pause-all',()=>state.studio.paused?action('resume'):action('pause',{text:byId('intermission').value}));
byId('intermission').oninput=()=>pauseDirty=true;
click('save-pause',async()=>{if(await action('pauseText',{text:byId('intermission').value}))pauseDirty=false;});
click('close-video',()=>action('closeVideo'));
click('close-call',()=>action('closeCall'));
click('effect',()=>action('effect'));
click('music',()=>action('music',{open:!state.studio.music}));
click('store-toggle',()=>action('shop',{open:!state.studio.shop}));
click('timer-go',()=>{
  const length=byId('timer-length');
  if (!contestTime(state) && !length.reportValidity()) return;
  action('timer',contestTime(state)?{action:state.studio.timer.left?'continue':'hold'}:{action:'start',seconds:length.valueAsNumber*60});
});
click('timer-add',()=>action('timer',{action:'add'}));
click('timer-end',()=>action('timer',{action:'end'}));
byId('template').replaceChildren(...templates.map(([name],i)=>new Option(name,String(i))));
function postcardProof() {
  byId('proof').textContent=byId('message').value||'Текст открытки';
  byId('proof-link').textContent=byId('target').value?byId('target').selectedOptions[0].text:'Прочитано';
}
function chooseTemplate(i) {
  byId('template').value=String(i);
  byId('message').value=templates[i][1];
  byId('target').value=templates[i][2];
  postcardProof();
}
chooseTemplate(0);
byId('template').onchange=e=>chooseTemplate(Number(e.target.value));
byId('target').onchange=byId('message').oninput=postcardProof;
click('send-card',()=>action('message',{text:byId('message').value,target:byId('target').value}));
click('withdraw',()=>action('withdraw'));
for (const [i,id] of ['invite-map','invite-room'].entries()) click(id,()=>{
  chooseTemplate(i);openPanel('post-panel');
});
click('copy-invite',async()=>{
  try {await navigator.clipboard.writeText(byId('practice-link').href);result('Ссылка скопирована.');}
  catch {result('Скопируйте адрес ссылки «Экран репетиции».',true);}
});
function drawPlan(force=false) {
  if (!dashboard || !state) return;
  const id=byId('plan-stop').value;
  const p=dashboard.plans[id]||{};
  if (!force && planDirty) {
    if (shownPlan!==JSON.stringify(p)) byId('plan-status').textContent='Сценарий изменён в другой вкладке. Выберите станцию заново.';
    else planVersion=dashboard.version;
    return;
  }
  const station=state.route.find(s=>s.id===id);
  planVersion=dashboard.version;
  planDirty=false;shownPlan=JSON.stringify(p);
  byId('speech').value=p.speech??'';
  byId('rules').value=p.rules??station?.task?.text??'';
  byId('plan-time').value=p.minutes??(station?.id==='start'?2:10);
  byId('reward').value=p.reward??100;
  byId('checklist').replaceChildren(...checklist.map((text,i)=>{
    const label=element('label'),box=element('input');
    box.type='checkbox';box.checked=!!p.done?.[i];
    label.append(box,document.createTextNode(text));return label;
  }));
  byId('plan-status').textContent=p.minutes?'Сохранено':'Заполните план этой станции.';
}
byId('plan-form').oninput=e=>{
  if (e.target.id!=='plan-stop') {planDirty=true;byId('plan-status').textContent='Есть несохранённые изменения';}
};
byId('plan-stop').onchange=()=>drawPlan(true);
click('station-plan',()=>{
  if (!planDirty) {byId('plan-stop').value=state.route[state.current].id;drawPlan(true);}
  openPanel('plan-panel');
});
byId('plan-form').onsubmit=async e=>{
  e.preventDefault();
  if(await action('plan',{stop:byId('plan-stop').value,version:planVersion,
    minutes:byId('plan-time').valueAsNumber,reward:byId('reward').valueAsNumber,
    speech:byId('speech').value,rules:byId('rules').value,
    done:[...byId('checklist').querySelectorAll('input')].map(box=>box.checked)})){
    planDirty=false;await getDashboard();
  }
};
async function ledger(id) {
  try {
    const reply=await fetch('api/admin/archive/'+id);
    if(!reply.ok) throw Error();
    const rows=await reply.json();
    byId('ledger-rows').replaceChildren(...rows.map(o=>{
      const row=element('p');
      row.append(element('strong',journalDate(o.created_at)+' · '+o.actor+' · '+(journalKinds[o.command.type]||o.command.type)),
        element('span',journalDescription({...o,effectiveAmount:o.command.amount,itemName:o.result.itemName,item:o.command.item})));
      return row;
    }));
    byId('ledger').showModal();
  } catch {result('Не удалось загрузить архив.',true);}
}
function renderSaves(saves) {
  byId('archives').replaceChildren(...saves.map(s=>{
    const row=element('div',undefined,'tools save-row');
    const info=element('div');
    info.append(element('strong',s.label),element('small',journalDate(s.at)+' · '+s.actor));
    row.append(info,controlButton('Журнал · '+s.count,()=>ledger(s.id)),
      controlButton('Восстановить',()=>confirmAction('Восстановить сохранение?',
        'Вернём состояние «'+s.label+'» от '+journalDate(s.at)+', включая балансы, тексты и финал. Текущая игра будет сохранена.',
        {type:'restore',id:s.id},'ВОССТАНОВИТЬ')));
    return row;
  }));
  if (!saves.length) byId('archives').textContent='Пока нет сохранений.';
}
async function getDashboard() {
  const serial=++refreshNumber;
  try {
    const reply=await fetch('api/admin/studio',{signal:AbortSignal.timeout(7000)});
    if (reply.status===401) {location.replace('login');return;}
    if (!reply.ok) throw Error();
    const d=await reply.json();
    if(serial!==refreshNumber || !state || d.version!==state.version) return;
    const updated=d.version!==dashboard?.version;
    dashboard=d;
    const counts=d.counts;
    const online=Object.keys(counts).reduce((n,k)=>n+(['lost','hidden'].includes(k)?0:counts[k]),0);
    byId('online-count').textContent='Онлайн · '+online;
    const categories={home:'Главная',map:'Карта',story:'Задание',room:'Квартира',catalog:'Магазин',video:'Видео',hidden:'В фоне',lost:'Нет связи'};
    byId('counts').replaceChildren(...Object.entries(categories).map(([k,name])=>{
      const row=element('div',name,'counts-row');row.append(element('strong',counts[k]||0));return row;
    }));
    byId('delivery').textContent=state.studio.card?'Получили '+d.delivery.sent+' · закрыли '+d.delivery.closed:'';
    if (!updated) return;
    const mode=byId('switch-mode');
    mode.hidden=false;mode.href=(d.rehearsal?d.live:d.practice)+'admin';
    mode.textContent=d.rehearsal?'Вернуться в эфир':'К репетиции';
    byId('practice-link').href=d.practice;
    byId('checks').replaceChildren(...d.checks.map(([name,ok,field])=>{
      const row=element('div',(ok?'✓  ':'!  ')+name,'check-row');
      row.dataset.ok=ok;
      if(field && !ok)row.append(controlButton('Изменить',async()=>{
        openPanel('text-panel');await fetchContent();
        byId('content-group').value='';byId('content-search').value='';
        selectField(field);renderContentList();
      }));
      return row;
    }));
    renderSaves(d.saves);drawPlan();
  } catch {byId('online-count').textContent='Статистика недоступна';}
}
function studioControls(locked) {
  const paused=!!state.studio.paused;
  for (const button of byId('balances').querySelectorAll('button')) button.disabled=locked;
  for (const id of ['pause-all','store-toggle','save-pause','save-plan','send-card','withdraw','close-call','close-video','music','effect','checkpoint','reset-game'])
    byId(id).disabled=locked;
  for (const id of ['depart','advance','finishTravel','openVideo','openCall','effect']) byId(id).disabled||=paused;
  byId('buy').querySelector('button').disabled||=paused||!state.studio.shop;
  if (!state.studio.shop) byId('quote').textContent='Магазин закрыт. Откройте его на пульте.';
  byId('back').disabled=locked||paused||!byId('back-stop').options.length;
  updateTime();
}
function updateTime() {
  if(!state) return;
  const st=state.studio;
  const left=contestTime(state);
  byId('contest').textContent=formatRideTime(left);
  byId('timer-input').hidden=!!left;
  byId('timer-go').textContent=left?(st.timer.left?'Продолжить':'Пауза конкурса'):'Запустить';
  byId('timer-go').disabled=!!(busy||pending||st.paused);
  byId('timer-end').disabled=byId('timer-add').disabled=byId('timer-go').disabled||!st.timer;
  const elapsed=st.started?Math.max(0,Math.floor((gameTime(state)-st.started)/1000)):0;
  let plan=0;
  for(const stop of state.route.slice(0,state.current+1)) plan+=(dashboard?.plans[stop.id]?.minutes??(stop.id==='start'?2:10))*60;
  const mode=st.rehearsal?'Репетиция':'Прямой эфир';
  const finish=state.current===state.route.length-1;
  const phase=st.paused?'Игра на паузе':finish?'Финальная остановка':
    state.travel?'В пути':state.current?'На станции':st.started?'На старте':'До старта';
  const timing=elapsed>plan?'Отставание '+formatRideTime(elapsed-plan):'До конца этапа по плану '+formatRideTime(plan-elapsed);
  byId('show-time').textContent=[mode,phase,st.started?formatRideTime(elapsed):'',st.started&&!finish?timing:''].filter(Boolean).join(' · ');
}
function renderStudio(changed) {
  const st=state.studio;
  document.body.classList.toggle('practice',st.rehearsal);
  byId('pause-all').textContent=st.paused?'▶ Продолжить':'Ⅱ Пауза';
  byId('paused-banner').hidden=!st.paused;
  if(changed) {planDirty=pauseDirty=false;dashboard=null;}
  if (!pauseDirty && st.pauseText) byId('intermission').value=st.pauseText;
  byId('sent').textContent=st.card?.text||'Открыток нет';
  byId('withdraw').hidden=!st.card;
  byId('store-toggle').textContent=st.shop?'Закрыть магазин':'Открыть магазин';
  byId('music').textContent=st.music?'Выключить музыку':'Включить музыку';
  const hint=byId('arrival-hint');
  hint.replaceChildren(element('p',state.finale.video?'Поздравление открыто':'Поздравление закрыто'),
    element('p',state.finale.call?'Звонок открыт':'Звонок скрыт'),
    controlButton('Управление финалом →',()=>openPanel('final-panel')));
  byId('close-video').hidden=!state.finale.video;
  byId('close-call').hidden=!state.finale.call;
  byId('back-stop').replaceChildren();
  options(byId('back-stop'),state.route.slice(0,state.current+(state.travel?1:0)).map((s,i)=>({name:s.name,id:String(i)})).reverse());
  options(byId('plan-stop'),state.route);
  state.teams.forEach((team,i)=>{
    const button=controlButton('+100 ❄',()=>action('credit',{team:team.id,amount:100}));
    byId('balances').children[i].append(button);
  });
  void getDashboard();
}
setInterval(updateTime,500);
setInterval(()=>{if(state && !document.hidden)void getDashboard();},4500);
