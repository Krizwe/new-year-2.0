'use strict';

let journalData = {operations:[],activePurchases:[],teams:[]};
let journalRequest = 0;
let journalSelection;
const journalKinds = {
  resetGame:'Начало новой игры',restore:'Восстановление игры',checkpoint:'Контрольная точка',
  back:'Возвращение автобуса',pause:'Пауза',resume:'Продолжение игры',pauseText:'Текст паузы',
  closeVideo:'Закрытие видео',closeCall:'Закрытие звонка',shop:'Магазин',timer:'Таймер конкурса',
  plan:'Сценарий',music:'Музыка',effect:'Искры и звон',message:'Открытка',withdraw:'Отзыв открытки',
  credit:'Начисление',buy:'Покупка',refundPurchase:'Возврат покупки',correctCredit:'Корректировка начисления',
  depart:'Отправление автобуса',advance:'Переход',finishTravel:'Завершение переезда',
  openVideo:'Открытие поздравления',openCall:'Открытие звонка',editText:'Изменение текста'
};
const journalDateFormat = new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'});
function journalDate(value) {
  return value ? journalDateFormat.format(new Date(value)) : 'До ведения журнала';
}
function snowflakes(value, signed = false) {
  if (value === undefined || value === null) return '—';
  return (signed && value > 0 ? '+' : '') + Number(value).toLocaleString('ru-RU') + ' ❄';
}
function journalDescription(operation) {
  const {command,result} = operation;
  switch (command.type) {
    case 'credit':
      return 'Начислено '+snowflakes(command.amount)+(operation.effectiveAmount !== command.amount ?
        ' · итог '+snowflakes(operation.effectiveAmount) : '');
    case 'buy':
    case 'refundPurchase':
      return operation.itemName || operation.item || 'Предмет';
    case 'correctCredit':
      return 'Было '+snowflakes(result.previousAmount)+' → стало '+snowflakes(result.correctedAmount);
    case 'depart':
    case 'advance':
    case 'finishTravel':
      return (result.from && result.to ? result.from+' → '+result.to : 'Переход по маршруту') +
        (result.duration || command.seconds ? ' · '+formatRideTime(result.duration || command.seconds) : '');
    case 'editText':
      return (operation.fieldLabel || command.field || 'Текст') + ' · ' + (command.value ?? '');
    case 'openVideo': return 'Поздравление доступно участникам';
    case 'openCall': return 'Звонок доступен участникам';
    case 'timer': return ({start:'Запуск',end:'Завершение',hold:'Пауза',continue:'Продолжение',add:'+1 мин'})[command.action];
    case 'music': case 'shop': return command.open?'Включено':'Выключено';
    default: return command.text||command.label||journalKinds[command.type]||command.type;
  }
}
function journalPurchaseEntry(purchase) {
  return journalData.operations.find(operation=>operation.id===purchase.operationId) || {
    id:null,actor:purchase.actor,createdAt:purchase.createdAt,command:{type:'buy',item:purchase.item,team:purchase.team},
    result:{price:purchase.price},team:purchase.team,teamName:purchase.teamName,
    item:purchase.item,itemName:purchase.name,delta:-purchase.price,active:true
  };
}
function findActivePurchase(operation) {
  return journalData.activePurchases.find(purchase=>purchase.item===operation.item && purchase.operationId===operation.id);
}
function journalButton(label,action,className = 'journal-row-button') {
  const button = element('button',label,className);
  button.type = 'button';
  button.onclick = action;
  return button;
}
function renderJournal() {
  const kind = byId('journal-kind').value;
  const team = byId('journal-team').value;
  const query = byId('journal-search').value.trim().toLocaleLowerCase('ru');
  const source = kind === 'active' ? journalData.activePurchases.map(journalPurchaseEntry) : journalData.operations;
  const financial = ['credit','buy','refundPurchase','correctCredit'];
  const filtered = source.filter(operation=>{
    const matchedKind = !kind || kind === 'active' || kind === operation.command.type ||
      (kind === 'route' && !financial.includes(operation.command.type) && operation.command.type !== 'editText');
    const words = [operation.actor,operation.teamName,operation.itemName,journalKinds[operation.command.type],
      journalDescription(operation),operation.result.reason,operation.id].join(' ').toLocaleLowerCase('ru');
    return matchedKind && (!team || operation.team === team) && (!query || words.includes(query));
  });
  byId('journal-total').textContent = journalData.operations.length;
  byId('journal-active-count').textContent = journalData.activePurchases.length;
  byId('journal-reversal-count').textContent = journalData.operations.filter(operation=>
    operation.command.type === 'refundPurchase' || operation.command.type === 'correctCredit').length;
  byId('journal-list-title').textContent = kind === 'active' ? 'Покупки в квартире' : 'История действий';
  byId('journal-shown').textContent = 'Показано '+filtered.length+' из '+source.length;
  byId('journal-empty').hidden = Boolean(filtered.length);
  byId('journal-empty').textContent = source.length ? 'По этим фильтрам операций нет.' :
    kind === 'active' ? 'Пока нет приобретённых предметов.' : 'Журнал пока пуст. Здесь появятся действия ведущих.';
  byId('journal-rows').replaceChildren(...filtered.map(operation => {
    const row = element('tr');
    const type = operation.command.type;
    const time = element('td',undefined,'journal-date');
    time.append(element('strong',journalDate(operation.createdAt)),element('small',operation.actor || 'Автор неизвестен'));
    const action = element('td');
    const typeLabel = element('span',journalKinds[type] || type,'journal-type '+(financial.includes(type)?type:'other'));
    const description = element('small',journalDescription(operation));
    description.title = description.textContent;
    action.append(typeLabel,description);
    if (type === 'buy') action.append(element('span',operation.active?'В квартире':'Отменена','journal-status'));
    if (type === 'credit' && operation.effectiveAmount !== operation.command.amount) action.append(element('span','Скорректировано','journal-status'));
    const teamCell = element('td',operation.teamName || 'Общая игра');
    const delta = element('td',snowflakes(operation.delta,true),operation.delta>0?'journal-delta-positive':operation.delta<0?'journal-delta-negative':'');
    const after = element('td',snowflakes(operation.result.afterBalance));
    const actions = element('td');
    const active = type === 'buy' && findActivePurchase(operation);
    actions.append(journalButton(active?'Отменить':type==='credit'?'Корректировать':'Детали',()=>openJournalEntry(operation)));
    row.append(time,action,teamCell,delta,after,actions);
    return row;
  }));
}
function detailRow(label,value) {
  const row = element('div');
  row.append(element('dt',label));
  const description = element('dd');
  if (value instanceof Node) description.append(value);
  else description.textContent = value ?? '—';
  row.append(description);
  byId('journal-detail-meta').append(row);
}
function journalCurrent() {
  if (!journalSelection) return null;
  if (journalSelection.id !== null) return journalData.operations.find(operation=>operation.id===journalSelection.id) || journalSelection.entry;
  const purchase = journalData.activePurchases.find(p=>p.item===journalSelection.item && p.operationId===null);
  return purchase ? journalPurchaseEntry(purchase) : journalSelection.entry;
}
function journalRelated(purchases,title,note) {
  byId('journal-related').hidden = !purchases.length;
  byId('journal-related-title').textContent=title;
  byId('journal-related-note').textContent=note;
  byId('journal-related-list').replaceChildren(...purchases.map(purchase=>{
    const row=element('li');
    row.append(element('span',(purchase.name || purchase.item)+' · '+snowflakes(purchase.price)));
    const full = journalData.activePurchases.find(p=>p.item===purchase.item && p.operationId===purchase.operationId);
    if (full) row.append(journalButton('К отмене →',()=>openJournalEntry(journalPurchaseEntry(full)),'text-button'));
    return row;
  }));
}
function renderJournalDetail() {
  const operation = journalCurrent();
  if (!operation) return;
  const type = operation.command.type;
  const {result} = operation;
  byId('journal-detail-kind').textContent=(journalKinds[type] || type)+(operation.id?' · №'+operation.id:'');
  byId('journal-detail-title').textContent=type==='credit'?'Корректировка начисления':
    journalSelection.mode==='refund'?'Отмена покупки':journalKinds[type] || 'Операция';
  byId('journal-detail-meta').replaceChildren();
  detailRow('Автор',operation.actor || 'Автор неизвестен');
  detailRow('Время',journalDate(operation.createdAt));
  detailRow('Команда',operation.teamName || 'Общая игра');
  if (operation.item) detailRow('Предмет',operation.itemName || operation.item);
  if (operation.delta !== undefined) detailRow('Изменение',snowflakes(operation.delta,true));
  if (result.beforeBalance !== undefined) detailRow('Баланс до',snowflakes(result.beforeBalance));
  if (result.afterBalance !== undefined) detailRow('Баланс после',snowflakes(result.afterBalance));
  if (type==='credit') detailRow('С учётом корректировок',snowflakes(operation.effectiveAmount));
  if (operation.relatedId) {
    const original = journalData.operations.find(entry=>entry.id===operation.relatedId);
    detailRow('Исходная операция',original?journalButton('№'+operation.relatedId+' · открыть',()=>openJournalEntry(original),'text-button'):'№'+operation.relatedId);
  }
  if (result.reason) detailRow('Причина',result.reason);
  const description=type==='editText' && typeof operation.command.previous==='string' ?
    (operation.fieldLabel || operation.command.field || 'Текст')+'\nБыло: '+operation.command.previous+'\nСтало: '+operation.command.value :
    journalDescription(operation);
  byId('journal-description').textContent=description;
  byId('journal-description').hidden=!description;
  byId('journal-action-form').hidden=journalSelection.mode==='detail';
  byId('journal-amount-label').hidden=journalSelection.mode!=='credit';
  byId('journal-amount').required=journalSelection.mode==='credit';
  byId('journal-confirm').dataset.action=journalSelection.mode;
  byId('journal-confirm').textContent=journalSelection.mode==='refund'?'Отменить покупку и вернуть снежинки':'Сохранить корректировку';
  if (journalSelection.mode==='credit') {
    journalRelated(journalData.activePurchases.filter(purchase=>purchase.team===operation.team),
      'Активные покупки команды','При уменьшении начисления учитывается весь остаток команды. При нехватке средств можно открыть покупку для отмены.');
  } else if (journalSelection.mode==='refund') {
    const purchase=findActivePurchase(operation);
    journalRelated(purchase?.blockedBy || [],'Зависимые покупки','Их требуется отменить перед возвратом этого предмета.');
  } else journalRelated([],'','');
  journalControls();
}
function openJournalEntry(operation) {
  const purchase=operation.command.type==='buy' && findActivePurchase(operation);
  journalSelection={id:operation.id,item:operation.item,entry:operation,expectedAmount:operation.effectiveAmount,
    mode:purchase?'refund':operation.command.type==='credit'?'credit':'detail'};
  byId('journal-amount').value=operation.effectiveAmount ?? '';
  byId('journal-reason').value='';
  byId('journal-action-error').textContent='';
  renderJournalDetail();
  const dialog=byId('journal-dialog');
  if (!dialog.open) dialog.showModal();
  journalControls();
}
function journalControls() {
  const dialog=byId('journal-dialog');
  if (!dialog?.open || !journalSelection || journalSelection.mode==='detail') return;
  const operation=journalCurrent();
  const team=journalData.teams.find(team=>team.id===operation.team);
  const before=team?.balance;
  const reason=byId('journal-reason').value;
  let after, hint, valid=Number.isSafeInteger(before);
  if (journalSelection.mode==='refund') {
    const purchase=findActivePurchase(operation);
    after=purchase && before !== undefined? before+purchase.price:undefined;
    hint=purchase?'Предмет исчезнет из квартиры, а '+snowflakes(purchase.price)+' вернутся команде.':
      'Покупка уже отменена или переоформлена.';
    if (purchase?.blockedBy.length) hint='Сначала отмените зависимые покупки.';
    valid=valid && Boolean(purchase) && !purchase.blockedBy.length;
  } else {
    const input=byId('journal-amount');
    const amount=input.valueAsNumber;
    const delta=amount-journalSelection.expectedAmount;
    after=Number.isSafeInteger(amount) && before!==undefined?before+delta:undefined;
    valid=valid && input.validity.valid && input.value!=='' && Number.isSafeInteger(amount) && delta!==0;
    hint=delta===0?'Укажите новую итоговую сумму начисления.':
      Number.isSafeInteger(delta)?(delta>0?'Будет добавлено ':'Будет снято ')+snowflakes(Math.abs(delta))+'.':'Укажите целую сумму.';
    if (operation.effectiveAmount!==journalSelection.expectedAmount) {
      hint='Начисление уже изменено. Закройте запись и откройте её снова.';
      valid=false;
    }
  }
  if (typeof after==='number' && after<0) {
    hint='Недостаточно '+snowflakes(-after)+'. Сначала отмените необходимые покупки команды.';
    valid=false;
  }
  if (typeof after==='number' && after>2147483647) {
    hint='Новый баланс превышает допустимый максимум.';
    valid=false;
  }
  byId('journal-before').textContent=snowflakes(before);
  byId('journal-after').textContent=snowflakes(after);
  byId('journal-after').parentElement.parentElement.dataset.invalid=String(typeof after==='number'&&(after<0||after>2147483647));
  byId('journal-action-hint').textContent=hint;
  byId('journal-confirm').disabled=busy || Boolean(pending) || !valid || reason.length>500;
  byId('journal-retry').hidden=busy || !pending || !['refundPurchase','correctCredit'].includes(pending.type);
}
async function loadJournal() {
  const request=++journalRequest;
  try {
    const reply=await fetch('api/admin/journal',{cache:'no-store',signal:AbortSignal.timeout(6000)});
    if (reply.status===401) {location.replace('login');return;}
    if (!reply.ok) throw Error();
    const data=await reply.json();
    if (request!==journalRequest) return;
    journalData=data;
    const team=byId('journal-team').value;
    byId('journal-team').replaceChildren(new Option('Все команды',''),...data.teams.map(team=>new Option(team.name,team.id)));
    if (data.teams.some(entry=>entry.id===team)) byId('journal-team').value=team;
    renderJournal();
    if (byId('journal-dialog').open) renderJournalDetail();
  } catch {
    if (request===journalRequest) result('Не удалось загрузить журнал. Попробуйте обновить.',true);
  }
}
function initializeJournal() {
  byId('journal-refresh').onclick=loadJournal;
  for (const id of ['journal-kind','journal-team']) byId(id).onchange=renderJournal;
  byId('journal-search').oninput=renderJournal;
  byId('journal-show-active').onclick=()=>{byId('journal-kind').value='active';renderJournal();};
  for (const id of ['journal-close','journal-cancel']) byId(id).onclick=()=>byId('journal-dialog').close();
  byId('journal-dialog').addEventListener('close',()=>{journalSelection=undefined;});
  byId('journal-amount').oninput=journalControls;
  byId('journal-reason').oninput=journalControls;
  byId('journal-action-form').onsubmit=async event=>{
    event.preventDefault();
    if (byId('journal-confirm').disabled) return;
    const operation=journalCurrent(),reason=byId('journal-reason').value;
    const command=journalSelection.mode==='refund'?
      {type:'refundPurchase',item:operation.item,operationId:operation.id,reason}:
      {type:'correctCredit',operationId:operation.id,expectedAmount:journalSelection.expectedAmount,amount:byId('journal-amount').valueAsNumber,reason};
    if (await submit(command)) byId('journal-dialog').close();
    else if (byId('journal-dialog').open) byId('journal-action-error').textContent=byId('result').textContent;
  };
  byId('journal-retry').onclick=async()=>{
    if (await submit()) byId('journal-dialog').close();
    else if (byId('journal-dialog').open) byId('journal-action-error').textContent=byId('result').textContent;
  };
}
