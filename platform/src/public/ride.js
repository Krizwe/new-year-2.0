'use strict';

function positionAlongRoute(from, to, progress) {
  const path = [[from.x,from.y],...(to.via || []),[to.x,to.y]];
  const segments = [];
  let length = 0;
  for (let i=1; i<path.length; i++) {
    const [x,y] = path[i-1];
    const [dx,dy] = [path[i][0]-x,path[i][1]-y];
    const distance = Math.hypot(dx*16/9,dy);
    if (!distance) continue;
    segments.push({x,y,dx,dy,start:length,distance});
    length += distance;
  }
  if (!segments.length) return {x:to.x,y:to.y,facing:1};
  const distance = length * Math.max(0,Math.min(1,progress));
  const segment = segments.find(part => distance < part.start + part.distance) || segments.at(-1);
  const fraction = Math.min(1,(distance-segment.start)/segment.distance);
  return {x:segment.x+segment.dx*fraction,y:segment.y+segment.dy*fraction,facing:segment.dx<0?-1:1};
}

function ridePosition(state, now = Date.now()) {
  now=state.studio?.paused||now;
  const from = state.route[state.current];
  const travel = state.travel;
  if (!travel) return {x:from.x,y:from.y,facing:1,progress:0,remaining:0,opening:false};
  const progress = Math.max(0,Math.min(1,(now-travel.startedAt)/(travel.arrivesAt-travel.startedAt)));
  return {...positionAlongRoute(from,state.route[travel.to],progress),progress,
    remaining:Math.max(0,Math.ceil((travel.arrivesAt-Math.max(now,travel.startedAt))/1000)),
    opening:now<travel.startedAt};
}

function formatRideTime(seconds) {
  return String(Math.floor(seconds/60)).padStart(2,'0') + ':' + String(seconds%60).padStart(2,'0');
}

function placeBarrier(gate,state) {
  const from = state.route[state.current];
  const to = state.route[state.current+1];
  gate.hidden = !to;
  if (!to) return;
  const point = positionAlongRoute(from,to,.08);
  gate.style.left = point.x+'%';
  gate.style.top = point.y+'%';
  gate.classList.toggle('is-open',Boolean(state.travel));
}
