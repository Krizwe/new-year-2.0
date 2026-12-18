'use strict';
const letter=byId('letter');
let device=crypto.randomUUID(),dismissed='',heard='',sound,playing=false,beat=0;
const channel='ny:'+location.pathname;
try {
  device=localStorage.getItem(channel+'device')||device;
  localStorage.setItem(channel+'device',device);
  dismissed=localStorage.getItem(channel+'read')||'';
} catch {}
function report() {
  const studio=routeState?.studio;
  if (!studio) return;
  const screen=document.hidden?'hidden':byId('video-dialog').open?'video':shelf.open?'catalog':
    byId('stop-dialog').open?'story':location.hash==='#map'?'map':location.hash==='#room'?'room':'home';
  const card=studio.card?.id;
  const delivered=card && (dismissed===card || (letter.open && !studio.paused));
  fetch('api/presence',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({device,screen,card:delivered?card:null,dismissed:dismissed===card}),
    signal:AbortSignal.timeout(5000)}).catch(()=>{});
}
function bell(note,delay=0) {
  if (!playing||!sound||document.hidden||routeState.studio.paused||byId('video-dialog').open) return;
  const start=sound.currentTime+delay;
  const oscillator=sound.createOscillator(),gain=sound.createGain();
  oscillator.frequency.value=440*2**(note/12);
  gain.gain.setValueAtTime(.0001,start);
  gain.gain.exponentialRampToValueAtTime(.052,start+.02);
  gain.gain.exponentialRampToValueAtTime(.0001,start+1.35);
  oscillator.connect(gain);gain.connect(sound.destination);
  oscillator.start(start);oscillator.stop(start+1.4);
}
byId('listen').onclick=async()=>{
  sound??=new AudioContext();
  if (playing) await sound.suspend(); else await sound.resume();
  playing=!playing;
  byId('listen').textContent=playing?'Выключить звук':'Включить звук';
  if (playing) bell(3);
};
setInterval(()=>{
  if (routeState?.studio?.music && playing) {
    const n=[-9,-2,3,7,5,3,-2,null,-4,0,3,8,7,3,0,null][beat++%16];
    if (n!==null) bell(n);
  }
},650);
function strip() {
  const st=routeState?.studio;
  if (!st) return;
  const bar=byId('broadcast-strip');
  byId('practice-tag').hidden=!st.rehearsal;
  byId('contest-tag').hidden=!st.timer;
  if (st.timer) byId('contest-tag').textContent=(st.timer.left?'Пауза · ':'Конкурс · ')+formatRideTime(contestTime(routeState));
  byId('shop-tag').hidden=st.shop || location.hash!=='#room';
  byId('listen').hidden=!st.music && !playing && !st.effect;
  bar.hidden=![...bar.children].some(child=>!child.hidden);
  const host=document.querySelector('#stop-dialog[open],#instructions[open],#catalog-dialog[open]')||document.body;
  if (bar.parentElement!==host) host.append(bar);
}
function broadcast(data) {
  const st=data.studio;
  if (st.effect && heard!==st.effect.id) {
    heard=st.effect.id;
    if (Math.abs(gameTime(data)-st.effect.at)<5000) {
      [0,4,7,12].forEach((note,i)=>bell(note,i*.16));
      const stars=element('div','✦　❄　✧　❄　✦','sparkles');
      document.body.append(stars);
      setTimeout(()=>stars.remove(),2400);
    }
  }
  strip();
  if (st.paused || (st.card && st.card.id!==dismissed)) {
    if (st.paused) byId('player').querySelector('video')?.pause();
    byId('letter-title').textContent=st.paused?'Небольшая остановка':'Друзья, вам открытка!';
    byId('letter-text').textContent=st.paused?st.pauseText:st.card.text;
    byId('dismiss').hidden=!!st.paused;
    byId('follow').hidden=!!st.paused||!st.card?.target;
    byId('follow').textContent=({map:'На карту',room:'В квартиру',home:'На главную'})[st.card?.target]||'Перейти';
    if (!letter.open) letter.showModal();
  } else if (letter.open) letter.close();
  report();
}
function dismissCard(follow) {
  const st=routeState.studio;
  if (st.paused || !st.card) return;
  dismissed=st.card.id;
  try {localStorage.setItem(channel+'read',dismissed);} catch {}
  letter.close();
  if (follow && st.card.target) {
    const next=st.card.target==='home'?'':'#'+st.card.target;
    if (location.hash===next) navigate(); else location.hash=next;
  }
  report();
}
letter.oncancel=e=>{e.preventDefault();dismissCard(false);};
byId('follow').onclick=()=>dismissCard(true);
byId('dismiss').onclick=()=>dismissCard(false);
window.addEventListener('hashchange',()=>{if(routeState?.studio) broadcast(routeState);});
document.addEventListener('visibilitychange',report);
setInterval(strip,500);
setInterval(report,8000);
