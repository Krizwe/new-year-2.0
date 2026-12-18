'use strict';

// Меряем путь в координатах рисунка 16:9. Опорная точка — середина между колёсами.
const roads = new WeakMap();
function parking(stop) {
  // На стоянке сохраняем направление подъезда, в том числе у ледяного дворца.
  const [x,y] = stop.via?.at(-1) || [stop.x,stop.y];
  return {x:stop.x, y:stop.y, facing:direction((stop.x-x)*16,(stop.y-y)*9), tilt:0};
}

function direction(dx,dy) {
  return dx < -.3*Math.hypot(dx,dy) ? -1 : 1;
}

function roadBetween(from, to) {
  const cached = roads.get(to);
  if (cached?.from === from) return cached;
  const start = parking(from), end = parking(to);
  const points = [[start.x,start.y], ...(to.via || []), [end.x,end.y]];
  const path = document.createElementNS('http://www.w3.org/2000/svg','path');
  const coords = (x,y) => (x*16)+' '+(y*9);
  let d = 'M'+coords(start.x,start.y);
  // Соседние квадратичные кривые имеют общую касательную в середине отрезка.
  for (let i=1; i<points.length-1; i++) {
    const [x,y] = points[i], [nx,ny] = points[i+1];
    d += ' Q'+coords(x,y)+' '+coords((x+nx)/2,(y+ny)/2);
  }
  path.setAttribute('d',d+' L'+coords(end.x,end.y));
  const road = {from, path, length:path.getTotalLength()};
  roads.set(to,road);
  return road;
}

function positionAlongRoute(from, to, progress) {
  if (progress <= 0) return parking(from);
  if (progress >= 1) return parking(to);
  const {path,length} = roadBetween(from,to);
  const at = length*progress;
  const point = path.getPointAtLength(at);
  // Оцениваем направление на участке длиной с автобус, пропуская мелкие изгибы.
  const busWidth = 60;
  const ahead = path.getPointAtLength(Math.min(length,at+busWidth/2));
  const behind = path.getPointAtLength(Math.max(0,at-busWidth/2));
  const dx = ahead.x-behind.x, dy = ahead.y-behind.y;
  // До 8° по уклону дороги, плавно выравниваем кузов при остановке.
  const ramp = Math.min(1,at/busWidth,(length-at)/busWidth);
  const tilt = ramp*16*dx*dy/Math.max(1,dx*dx+dy*dy);
  return {x:point.x/16, y:point.y/9, facing:direction(dx,dy), tilt};
}

function drawBus(bus, point) {
  bus.style.left = point.x + '%';
  bus.style.top = point.y + '%';
  bus.style.setProperty('--facing',point.facing);
  bus.style.setProperty('--tilt',point.tilt+'deg');
}

// Короткий разгон и торможение без изменения длительности рейса.
function travelDistance(t, duration) {
  const ramp = Math.min(.15, 600/duration);
  const edge = Math.min(t,1-t);
  const distance = (edge < ramp ? edge*edge/(2*ramp) : edge-ramp/2)/(1-ramp);
  return t < .5 ? distance : 1-distance;
}

function ridePosition(state, now = Date.now()) {
  now=state.studio?.paused||now;
  const from = state.route[state.current];
  const travel = state.travel;
  if (!travel) return {...parking(from),progress:0,remaining:0,opening:false};
  const progress = Math.max(0,Math.min(1,(now-travel.startedAt)/(travel.arrivesAt-travel.startedAt)));
  const distance = travelDistance(progress,travel.arrivesAt-travel.startedAt);
  return {...positionAlongRoute(from,state.route[travel.to],distance),progress,
    remaining:Math.max(0,Math.ceil((travel.arrivesAt-Math.max(now,travel.startedAt))/1000)),
    opening:now<travel.startedAt};
}

function formatRideTime(seconds) {
  return String(Math.floor(seconds/60)).padStart(2,'0') + ':' + String(seconds%60).padStart(2,'0');
}
