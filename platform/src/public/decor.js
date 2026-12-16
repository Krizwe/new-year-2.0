'use strict';
// Position ornaments in the spaces between the four scalloped light strings.
// Coordinates are percentages of the tree stage, in both views.
const ornamentPlaces = [
  [[51,20],[46.5,48],[54,64],[38.9,73.5]],
  [[47.5,33],[55,48],[43.5,61],[55.4,78.3]],
  [[54.5,33],[50.8,50],[61,60],[45.3,78.4]],
  [[51,36],[58.7,46],[47,64],[52,79.8]],
  [[42.7,45],[40,59]], [[57.5,62],[58.7,76.5]],
  [[50.5,65],[42,76.6]], [[61.9,73.5],[48.6,79.8]]
];

// Each base is measured in its sprite cell. Floor and shelf heights are in scene coordinates.
const bases = {
  feast: [88,87,82,82,98,98,98,96,63,63,63,63,90,87,92,90],
  ornaments: [95,95,93,88],
  keepsakes: [94,97,94,95,92,94,91,91]
};
function placeOnSurface(layer,sheet,i,x,y,width,wide) {
  const part = sprite(sheet,i,x,y,width);
  let foot, spread;
  if (sheet === 'feast') {
    foot = bases.feast[i];
    spread = [52,72,79,77,33,32,32,46,64,64,64,64,44,68,48,48][i];
    if (wide) width *= i>=4 && i<8 ? .77 : .86;
  } else if (sheet === 'ornaments') {
    foot = bases.ornaments[i-12];
    spread = [74,66,90,91][i-12];
    width *= wide ? .85 : .76;
    [x,y] = (wide ? [[39,92],[62,92],[46,96],[55.6,96.5]] :
                    [[39,92],[62,92],[46.6,96],[55,96.5]])[i-12];
  } else {
    const k = i < 8 ? i-4 : i-8;
    foot = bases.keepsakes[k];
    spread = [83,38,84,47,80,45,80,81][k];
    y = [77.4,78.2,46,46,86,86,86,86][k];
  }
  layer.classList.add('standing');
  part.style.left = x+'%';
  part.style.top = y+'%';
  part.style.width = width+'%';
  part.style.setProperty('--cast', (x-55)*.33+'%');
  part.style.setProperty('--foot',foot+'%');
  part.style.setProperty('--spread',spread+'%');
  layer.append(part);
}
function sprite(sheet, index, x, y, size) {
  const part = element('span',undefined,'sprite ' + sheet);
  part.style.backgroundPosition = (index%4 * 100/3) + '% ' + (Math.floor(index/4)*100/3) + '%';
  part.style.left = x + '%';
  part.style.top = y + '%';
  part.style.width = size + '%';
  return part;
}

// Source rectangles in the 1254 × 1254 painting. The curved rows share empty corners.
const trimRegions = [
  [0,9,1254,274], [0,230,1254,246], [0,428,1254,239], [0,625,1254,282],
  [8,950,222,254], [234,943,191,300], [427,952,233,250], [625,945,269,260], [888,954,366,237]
];
function paintedTrim(layer, index, x, y, width, height, rotation=0) {
  const [sx,sy,w,h] = trimRegions[index];
  const part = element('span', undefined, 'trim trim-' + index);
  Object.assign(part.style, {
    left:x+'%', top:y+'%', width:width+'%', height:height+'%',
    backgroundSize:(125400/w)+'% '+(125400/h)+'%',
    backgroundPosition:(sx ? 100*sx/(1254-w) : 0)+'% '+100*sy/(1254-h)+'%',
    transform:'rotate('+rotation+'deg)'
  });
  layer.append(part);
}
function winterArt(layer,sheet,i,icon) {
  if (sheet === 'festoon') {
    layer.classList.add('garland');
    const positions = [[19,7,67,12],[11,85,70,8.6],[11,91,70,8],[11,79.5,70,10]];
    if (icon) paintedTrim(layer,i,1,33,98,34);
    else paintedTrim(layer,i,...positions[i]);
  } else if (sheet === 'glass') {
    layer.classList.add('glass');
    if (icon) paintedTrim(layer,i+4,...[[15,10,70,80],[23,8,54,84],[12,10,76,80],[8,10,84,80]][i]);
    else if (i===0) {
      for (const place of [[35,29,7,11,-12],[44,47,5,8,15],[28,52,5.5,8.5,7],
                           [59,39,7,11,9],[66,25,5,8,-8],[73,52,6,9,-14]]) {
        paintedTrim(layer,4,...place);
      }
    } else if (i===1) paintedTrim(layer,5,33,51,11,24);
    else if (i===2) {
      paintedTrim(layer,6,38,12,14,23,180);
      paintedTrim(layer,6,57,12,14,23,90);
      paintedTrim(layer,6,19,55,15,24);
      paintedTrim(layer,6,69,55,15,24,-90);
    } else paintedTrim(layer,7,56,54,19,24);
  } else if (i===1) {
    layer.classList.add('aurora');
    layer.append(element('span',undefined,'rays'));
  } else {
    const sleigh = element('span',undefined,'ride');
    paintedTrim(sleigh,8,0,0,100,100);
    layer.append(sleigh);
  }
}

function itemArt(item, mode) {
  const icon = mode === 'icon';
  const layer = element('span',undefined,icon ? 'product-art' : mode);
  layer.dataset.item = item.id;
  layer.setAttribute('aria-hidden', 'true');
  const [sheet, number] = item.decoration.split(':');
  const i = Number(number);
  const put = (x,y,size) => layer.append(sprite(sheet,i,x,y,size));
  if (!icon && (sheet === 'glass' || sheet === 'sky')) layer.classList.add('panes');
  if (sheet === 'festoon' || sheet === 'glass' || (sheet === 'sky' && (i===1 || i===3))) {
    winterArt(layer,sheet,i,icon);
  } else if (sheet === 'curtains') {
    layer.classList.add('drapes');
    layer.style.setProperty('--panel',i*100/3 + '%');
  } else if (sheet === 'lace') {
    // Each draped cover occupies a separate strip of the 920px sheet.
    const [top,bottom] = [[61,228],[272,441],[483,665],[708,878]][i];
    const part = element('span',undefined,'tv-cover');
    part.style.backgroundSize = '100% ' + 92000/(bottom-top) + '%';
    part.style.backgroundPosition = '0 ' + 100*top/(920-bottom+top) + '%';
    layer.classList.add('linen-tv');
    layer.append(part);
  } else if (sheet === 'cloth') {
    // Separate the tabletop and the hanging skirt to fit the two perspectives.
    layer.classList.add('linen-table');
    const pieces = i < 2 ? [[21,131],[131,294]] : [[299,402],[402,598]];
    for (const [top,bottom] of pieces) {
      const part = element('span',undefined,'linen');
      part.style.backgroundSize = '200% ' + 102400/(bottom-top) + '%';
      part.style.backgroundPosition = (i%2)*100 + '% ' + 100*top/(1024-bottom+top) + '%';
      layer.append(part);
    }
  } else if (['feast','ornaments','keepsakes'].includes(sheet)) {
    if (icon) put(50,50,95);
    else if (sheet === 'ornaments' && i<8) {
      const size = (i<4 ? 3.65 : 4.1) * (mode==='decoration' ? 1 : .8);
      for (const [x,y] of ornamentPlaces[i]) {
        // Keep the lowest row clear of the taller figures in the close-up.
        put(x,mode==='detail-item' && y>72 ? y-1.8 : y,size);
      }
    } else if (sheet === 'ornaments' && i<12) {
      // Align the socket of each topper to the fir tip, independent of stage aspect ratio.
      const wide = mode === 'decoration';
      const part = sprite(sheet,i,wide ? 51.3 : 51.5,wide ? 14.2 : 14.4,wide ? 6.88 : 6.2);
      const socketX = [111,108,107,106][i-8] / 216;
      part.style.transform = 'translate(' + (-100*socketX) + '%, -90%)';
      layer.append(part);
    } else if (sheet === 'feast' && i>=8 && i<12) {
      layer.classList.add('settings');
      layer.style.zIndex = 64;
      for (const x of [12,38,51,64,89]) {
        placeOnSurface(layer,sheet,i,x,x===12 || x===89 ? 59 : 64,11,mode==='decoration');
      }
    } else {
      const widths = {
        feast:[13,13,18,15,18,17,17,14,0,0,0,0,12,11,11,12],
        ornaments:[0,0,0,0,0,0,0,0,0,0,0,0,13,13,14,13],
        keepsakes:[60,60,60,60,12,15,13,13,13,18,15,21,13,15,14,15]
      };
      if (sheet === 'keepsakes' && i<4) layer.classList.add('replacement-tv');
      const grounded = sheet === 'feast' || (sheet === 'ornaments' && i>=12) ||
        (sheet === 'keepsakes' && (i>=12 || (i>=4 && i<8)));
      if (grounded) {
        const y = sheet === 'feast' ? [46,52,49,46,38,36,37,35,0,0,0,0,54,63,63,54][i] : item.y;
        if (sheet === 'feast') layer.style.zIndex = y;
        placeOnSurface(layer,sheet,i,item.x,y,widths[sheet][i],mode==='decoration');
      } else put(item.x,item.y,widths[sheet][i]);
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
const bulbColors = ['#f78048','#ffda73','#93d9ed','#99e6bd','#ffa885'];
function light(x,y,r,color,n,shape=0,scale=1) {
  const form = [
    `<circle r="${r}" fill="${color}"/>`,
    `<path d="M0 -8 L2 -2 8 0 2 2 0 8 -2 2 -8 0 -2 -2Z" fill="${color}"/>`,
    `<rect x="-4" y="-4" width="8" height="10" rx="2" fill="${color}" stroke="#a87838"/><path d="M-5 -4L0 -8 5 -4" fill="#71442b"/>`,
    '<rect x="-2" y="0" width="4" height="12" fill="#ffeec8"/><path d="M0 -9Q7 0 0 1Q-5 0 0 -9" fill="#ffcd5a"/>'
  ][shape];
  return `<g transform="translate(${x} ${y}) scale(${scale})"><g class="twinkle" style="animation-delay:-${(n*7%13)/5}s">
    <circle class="halo" r="${r*2.8}" fill="${color}" opacity=".46"/>${form}<circle r="1.4" fill="#fffce4"/></g></g>`;
}
function swag(x,y,w,depth,n,style,icon=false) {
  const path = `M${x} ${y} q${w/2} ${2*depth} ${w} 0`;
  return `<path d="${path}" stroke="#66462e" stroke-width="1.6" fill="none"/>` +
    rangeArt(n,(j)=>{
      const t=(j+.5)/n;
      return light(x+t*w,y+depth*4*t*(1-t),3.5,style===1?'#ffdf79':bulbColors[j%5],j,style,icon?4:style===3?.48:.8);
    });
}
const designs = {
  lights:(i,icon)=>['400 280',icon?swag(30,75,340,85,7,i,true):rangeArt(4,j=>{
    const width=30+19*j;
    return swag(204-j-width/2,68+j*39,width,11+j*1.6,4+j,i);
  }),0],
  mesh:(i,icon)=>{
    let lights='';
    if(i===1||i===0) {
      lights=rangeArt(12,k=>{
        const n=i?8:2+(k*7%4),x=107+18*k;
        return `<path d="M${x} 27v${n*22}" stroke="#c5b488" stroke-width=".7" opacity=".68" fill="none"/>`+
          rangeArt(n,j=>light(x,44+22*j,1.9,i?'#ffe49a':'#c4faff',k+j));
      });
      if(i) lights+=rangeArt(8,k=>`<path d="M107 ${44+22*k}h198" stroke="#e9d8b0" stroke-width=".65" opacity=".5"/>`);
    } else lights=swag(107,25,196,50,13,i===3?1:0);
    return ['400 280',`<g transform="${icon?'translate(-90 8) scale(1.45 1.15)':''}">${lights}</g>`,2];
  },
  sky:i=>{
    const winter = i===0 ?
      rangeArt(75,k=>`<circle class="fall" style="animation-delay:-${k%25/5}s" cx="${k*71%242}" cy="${k*31%194}" r="${.65+(k%3)*.48}" fill="#fff9e6" opacity=".8"/>`) :
      rangeArt(3,k=>`<g transform="translate(${[60,179,98][k]} ${[58,82,138][k]})"><g class="burst" style="animation-delay:-${k*.75}s">${rangeArt(18,j=>`<path transform="rotate(${j*20})" d="M0 9V46" stroke="${['#ffd654','#ff7784','#adf8ff'][k]}" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="5 4 1 3"/>`)}</g></g>`);
    return ['400 280',`<svg x="78" y="32" width="248" height="188" viewBox="0 0 248 188" overflow="hidden">${winter}</svg>`,0];
  }
};
