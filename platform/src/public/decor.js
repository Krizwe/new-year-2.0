'use strict';
// Each painted close-up has its own coordinate system, shared by the room and the shop.
const ornamentPlaces = [
  [[50,22],[38,46],[53,60],[29,73]],
  [[46,33],[59,44],[41,62],[64,71]],
  [[55,29],[48,49],[64,58],[39,76]],
  [[43,40],[56,54],[35,55],[51,73]],
  [[51,38],[31,65]], [[57,36],[47,68]], [[44,54],[69,66]], [[60,65],[50,44]]
];
function sprite(sheet, index, x, y, size) {
  const part = element('span',undefined,'sprite ' + sheet);
  part.style.backgroundPosition = (index%4 * 100/3) + '% ' + (Math.floor(index/4)*100/3) + '%';
  part.style.left = x + '%';
  part.style.top = y + '%';
  part.style.width = size + '%';
  return part;
}

function itemArt(item, mode) {
  const icon = mode === 'icon';
  const layer = element('span',undefined,icon ? 'product-art' : mode);
  layer.dataset.item = item.id;
  layer.setAttribute('aria-hidden', 'true');
  const [sheet, number] = item.decoration.split(':');
  const i = Number(number);
  const put = (x,y,size) => layer.append(sprite(sheet,i,x,y,size));
  if (sheet === 'curtains') {
    layer.classList.add('drapes');
    layer.style.setProperty('--panel',i*100/3 + '%');
  } else if (sheet === 'cloth' || sheet === 'lace') {
    // Separate the tabletop and the hanging skirt to fit the two perspectives.
    const cloth = sheet === 'cloth';
    layer.classList.add(cloth ? 'linen-table' : 'linen-tv');
    const row = i < 2 ? 0 : 1;
    const pieces = cloth ? (row ? [[299,402],[402,598]] : [[21,131],[131,294]]) :
      (row ? [[818,1014]] : [[615,800]]);
    for (const [top,bottom] of pieces) {
      const part = element('span',undefined,'linen');
      part.style.backgroundSize = '200% ' + 102400/(bottom-top) + '%';
      part.style.backgroundPosition = (i%2)*100 + '% ' + 100*top/(1024-bottom+top) + '%';
      layer.append(part);
    }
  } else if (['feast','ornaments','keepsakes'].includes(sheet)) {
    if (icon) put(50,50,95);
    else if (sheet === 'ornaments' && i<8) {
      for (const [x,y] of ornamentPlaces[i]) put(50+(x-50)*.52,y,i<4 ? 4.1 : 4.8);
    } else if (sheet === 'feast' && i>=8 && i<12) {
      layer.classList.add('settings');
      layer.style.zIndex = 64;
      for (const x of [14,39,51,63,87]) put(x,x===14 || x===87 ? 60 : 64,10);
    } else {
      const widths = {
        feast:[13,13,18,14,19,17,17,13,0,0,0,0,12,11,11,11],
        ornaments:[0,0,0,0,0,0,0,0,8,8,8,8,12,12,11,11],
        keepsakes:[60,60,60,60,12,15,13,13,13,18,15,21,13,15,14,15]
      };
      if (sheet === 'keepsakes' && i<4) layer.classList.add('replacement-tv');
      if (sheet === 'feast') layer.style.zIndex = Math.round(item.y);
      put(item.x,item.y,widths[sheet][i]);
    }
  } else {
    // Only fixed, locally authored vector designs are rendered as markup.
    const design = designs[sheet];
    if (Object.hasOwn(designs,sheet)) {
      const [box, shapes, order] = design(i,icon);
      layer.style.zIndex = icon ? 0 : order;
      layer.innerHTML = '<svg viewBox="0 0 '+box+'" preserveAspectRatio="'+
        (icon ? 'xMidYMid meet' : 'none')+'" aria-hidden="true">'+shapes+'</svg>';
    }
  }
  if (icon && ['sky','glass','mesh','lights'].includes(sheet)) layer.classList.add('night-icon');
  if (mode === 'decoration') {
    layer.removeAttribute('aria-hidden');
    layer.setAttribute('role','img');
    layer.setAttribute('aria-label',item.name);
  }
  return layer;
}

const rangeArt = (n,draw) => Array.from({length:n},(_,i)=>draw(i)).join('');
const bulbColors = ['#ff4740','#ffe978','#63e5ff','#99ff90','#ff9cf8'];
function light(x,y,r,color,n,shape=0,scale=1) {
  const form = [
    `<circle r="${r}" fill="${color}"/>`,
    `<path d="M0 -8 L2 -2 8 0 2 2 0 8 -2 2 -8 0 -2 -2Z" fill="${color}"/>`,
    `<rect x="-4" y="-4" width="8" height="10" rx="2" fill="${color}" stroke="#a87838"/><path d="M-5 -4L0 -8 5 -4" fill="#71442b"/>`,
    '<rect x="-2" y="0" width="4" height="12" fill="#ffeec8"/><path d="M0 -9Q7 0 0 1Q-5 0 0 -9" fill="#ffcd5a"/>'
  ][shape];
  return `<g transform="translate(${x} ${y}) scale(${scale})"><g class="twinkle" style="animation-delay:-${(n*7%13)/5}s">
    <circle r="${r*2.6}" fill="${color}" opacity=".24"/>${form}<circle r="1.4" fill="#fffce4"/></g></g>`;
}
function swag(x,y,w,depth,n,style,icon=false) {
  const path = `M${x} ${y} q${w/2} ${2*depth} ${w} 0`;
  return `<path d="${path}" stroke="#66462e" stroke-width="1.6" fill="none"/>` +
    rangeArt(n,(j)=>{
      const t=(j+.5)/n;
      return light(x+t*w,y+depth*4*t*(1-t),3.5,style===1?'#ffdf79':bulbColors[j%5],j,style,icon?4:style===3?.6:1);
    });
}
const designs = {
  lights:(i,icon)=>['400 280',icon?swag(30,75,340,85,7,i,true):rangeArt(4,j=>{
    const width=33+18*j;
    return swag(200-width/2,71+j*36,width,15+j*2,(i===3?3:4)+j,i);
  }),0],
  mesh:(i,icon)=>{
    let lights='';
    if(i===1||i===0) {
      lights=rangeArt(12,k=>{
        const n=i?8:2+(k*7%4),x=90+20*k;
        return `<path d="M${x} 27v${n*22}" stroke="#dbc592" fill="none"/>`+
          rangeArt(n,j=>light(x,44+22*j,2.6,i?'#ffe49a':'#c4faff',k+j));
      });
      if(i) lights+=rangeArt(8,k=>`<path d="M90 ${44+22*k}h220" stroke="#ffeebb" opacity=".45"/>`);
    } else lights=swag(77,28,245,50,13,i===3?1:0);
    return ['400 280',`<g transform="${icon?'translate(-90 8) scale(1.45 1.15)':''}">${lights}</g>`,2];
  },
  glass:(i,icon)=>{
    const flake=rangeArt(6,k=>`<path transform="rotate(${60*k})" d="M0 0V-18M-5 -12L0 -7 5 -12" fill="none" stroke="#fffdf2" stroke-width="2"/>`);
    const art=[
      `<g fill="#fff">${flake}<g transform="translate(34 -26)scale(.64)">${flake}</g><g transform="translate(-32 19)scale(.55)">${flake}</g></g>`,
      '<circle cy="6" r="20" fill="white"/><circle cy="-20" r="13" fill="white"/><path d="M-10 -30l3 -14h14l3 14" fill="#7e94a3"/><path d="M-13 -8h26" stroke="#b83f25" stroke-width="6"/><circle cy="-23" r="2"/><path d="M0 -20l15 4h-15" fill="orange"/>',
      rangeArt(4,k=>`<g transform="rotate(${90*k}) translate(-33 -32)">${flake}</g>`),
      rangeArt(3,k=>`<path transform="translate(${(k-1)*21} 0) scale(${k===1?1:.7})" d="M0 -38L-13 -9H-7L-19 10H-11L-22 25H22L11 10H19L7 -9H13Z" fill="#fffaf0"/>`)
    ][i];
    const place=icon?'200 147': ['144 100','138 175','258 119','266 174'][i];
    return ['400 280',`<g transform="translate(${place}) scale(${icon?2.6:1})">${art}</g>`,1];
  },
  sky:(i,icon)=>{
    const winter=[
      rangeArt(75,k=>`<circle class="fall" style="animation-delay:-${k%25/5}s" cx="${k*71%242}" cy="${k*31%194}" r="${1.1+k%3}" fill="#fff"/>`),
      rangeArt(17,k=>`<path class="twinkle" style="animation-delay:-${k/7}s" d="M0 ${32+3*k} C110 -20 144 150 250 20" fill="none" stroke="${k<9?'#5effcb':'#c69fff'}" opacity=".22" stroke-width="5"/>`),
      rangeArt(3,k=>`<g transform="translate(${[60,179,98][k]} ${[58,82,138][k]})"><g class="burst" style="animation-delay:-${k*.75}s">${rangeArt(18,j=>`<path transform="rotate(${j*20})" d="M0 9V46" stroke="${['#ffd654','#ff7784','#adf8ff'][k]}" stroke-width="3" stroke-dasharray="8 3"/>`)}</g></g>`),
      '<g class="ride"><path d="M71 93q14 19 46 9l18 -20 -9 31H79Z" fill="#ca3424" stroke="#f9cc62" stroke-width="3"/><path d="M74 121h57q13 -2 10 -10M91 111v10m26 -10v10" fill="none" stroke="#ffe58b" stroke-width="3"/><circle cx="96" cy="76" r="12" fill="#fff5d6"/><path d="M80 71l14 -16 15 16M80 100q10 -34 31 -1" fill="#c53020"/><path d="M132 95l32 -12 9 -24 16 8 -10 6 -5 20 -9 15 1 -15 -20 2 -9 14" fill="#82411e" stroke="#ffdb89" stroke-width="2"/></g>'
    ][i];
    return ['400 280',`<svg x="78" y="32" width="248" height="188" viewBox="0 0 248 188" overflow="hidden">${winter}</svg>`,0];
  },
  festoon:(i,icon)=>{
    const count=[15,32,44,18][i];
    const y=icon?110:[29,331,373,314][i];
    return ['400 400',rangeArt(count,k=>{
      const x=45+310*k/(count-1);
      const wave=Math.sin(k/(count-1)*Math.PI);
      const color=['#b73422','#e8a33a','#177567','#b92a36','#337ca4'][k%5];
      const shape=[
        `<path d="M-11 0H11L0 27Z" fill="${color}" stroke="#985527"/>`,
        `<ellipse rx="8" ry="5" fill="none" stroke="${color}" stroke-width="4"/>`,
        rangeArt(7,j=>`<path d="M-6 0L6 ${j*3-9}" stroke="${j%2?'#fff':'#a7b6c6'}" stroke-width="3"/>`),
        `<path d="M-14 -7L12 7M-14 7L12 -7M-14 0H10" stroke="#275235" stroke-width="6"/>${k%4?'':'<path d="M-11 -7L11 7V-7L-11 7Z" fill="#c63c25" stroke="#eca757"/>'}`
      ][i];
      return `<g transform="translate(${x} ${y+wave*(icon?85:[25,22,10,2][i])}) scale(${icon?1.7:1})">${shape}</g>`;
    }),3];
  }
};
