import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, createReadStream, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { mediaDir, type GameConfig } from './config.ts';
import { readStudio,presence,archiveJournal } from './studio.ts';
import { pool,gameQuery,practicePath,rehearsal } from './db.ts';
import { readJournal } from './journal.ts';
import { session, loginAdmin, logout, sessionCookie } from './auth.ts';
import { applyCommand, HttpError, readState, readContent, visitStart } from './game.ts';

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(data));
}
async function body(req: IncomingMessage): Promise<Record<string,unknown>> {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new HttpError(415,'Нужен JSON.');
  if (req.headers.origin && (!URL.canParse(req.headers.origin) || new URL(req.headers.origin).host !== req.headers.host))
    throw new HttpError(403,'Недопустимый источник запроса.');
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw new HttpError(413,'Слишком большой запрос.');
    parts.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new HttpError(400,'Некорректный JSON.');
}
function video(req: IncomingMessage, res: ServerResponse, name: string) {
  const path = join(mediaDir,name);
  const size = statSync(path).size;
  const range = req.headers.range;
  let start = 0, end = size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || !(match[1] || match[2])) {
      res.writeHead(416,{'Content-Range':'bytes */' + size}).end(); return;
    }
    start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    end = match[1] && match[2] ? Math.min(end, Number(match[2])) : end;
    if (start > end || start >= size) { res.writeHead(416,{'Content-Range':'bytes */' + size}).end(); return; }
    res.setHeader('Content-Range','bytes ' + start + '-' + end + '/' + size);
  }
  res.writeHead(range ? 206 : 200, {'Content-Type':extname(name) === '.webm' ? 'video/webm' : 'video/mp4',
    'Accept-Ranges':'bytes','Content-Length':end-start+1});
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = createReadStream(path,{start,end});
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy()).pipe(res);
}

export function createApp(config: GameConfig, basePath = '') {
  if (basePath && !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(basePath))
    throw new Error('BASE_PATH должен быть пустым или иметь вид /new-year без завершающего слеша.');
  const assets = new Map<string,{type:string; data:Buffer}>();
  function asset(url: string, file: URL | string, type: string) {
    assets.set(url, {type, data:readFileSync(file)});
  }
  for (const name of ['studio.js','broadcast.js','studio.css','style.css','director.css','journal.css','ride.css','texts.js','ride.js','journal.js','landing.css','map.css','nutcracker.css','catalog.css','decor.js','play.js','admin.js','login.js','sync.js']) {
    asset('/public/' + name,new URL('./public/' + name,import.meta.url),name.endsWith('.css')?'text/css':'text/javascript');
  }
  for (const name of ['cover-map','cover-room','cover-pine','cover-snow','cover-grain','cover-paper','map-bus',
    'table-detail','tree-detail','window-detail','tv-detail','tv-classic','tv-covers',
    'feast','ornaments','keepsakes','linen','curtains','tulle','winter-trim',
    'mandarins','fir','squirrel','hare','bear','owl','nutcracker','nutcracker-town',
    'queen','palace','cub','arctic','skater','rink','bus-stop','bus-stop-portrait']) {
    asset('/public/' + name + '.webp',new URL('./public/' + name + '.webp',import.meta.url),'image/webp');
  }
  for (const image of Object.values(config.images)) asset('/media/' + image,join(mediaDir,image),'image/webp');
  for (const [url,file] of [['/','index.html'],['/admin','admin.html'],['/login','login.html']])
    asset(url,new URL('./' + file,import.meta.url),'text/html; charset=utf-8');
  const attempts = new Map<string,number>();
  const reset = setInterval(() => attempts.clear(),60000);
  reset.unref();
  const server = createServer((req,res)=>{
    const practice = Boolean(practicePath) && (req.url||'').startsWith(basePath+practicePath+'/');
    rehearsal.run(practice,()=>serve(req,res,basePath+(practice?practicePath:'')));
  });
  async function serve(req:IncomingMessage,res:ServerResponse,prefix:string) {
    const requestPath = req.url?.split('?')[0] || '/';
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    try {
      if (prefix && requestPath === prefix && (req.method === 'GET' || req.method === 'HEAD')) {
        res.writeHead(308,{Location:prefix + '/' + (req.url?.slice(requestPath.length) || '')}).end(); return;
      }
      if (prefix && !requestPath.startsWith(prefix + '/')) throw new HttpError(404,'Страница не найдена.');
      const path = requestPath.slice(prefix.length);
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (path === '/api/health') {
          try { await pool.query('SELECT 1'); json(res,200,{database:'ok'}); }
          catch { json(res,503,{database:'unavailable'}); }
          return;
        }
        if (path === '/api/admin/studio' || path.startsWith('/api/admin/archive/')) {
          if (!await session(req.headers.cookie)) throw new HttpError(401,'Войдите в панель администратора.');
          json(res,200,path==='/api/admin/studio'?await readStudio(config,basePath):await archiveJournal(path.split('/').pop()!));return;
        }
        if (path === '/api/state') { res.setHeader('X-Game-Time',Date.now()); json(res,200,await readState(config,prefix)); return; }
        if (path === '/api/admin/journal') {
          if (!await session(req.headers.cookie)) throw new HttpError(401,'Войдите в панель администратора.');
          json(res,200,await readJournal(config)); return;
        }
        if (path === '/api/admin/content') {
          if (!await session(req.headers.cookie)) throw new HttpError(401,'Войдите в панель администратора.');
          json(res,200,await readContent(config)); return;
        }
        if (path === '/api/finale/video') {
          const gate = await gameQuery('SELECT video_open FROM game WHERE id=1');
          if (!gate.rows[0]?.video_open) throw new HttpError(404,'Ролик закрыт.');
          if (config.finale.video.includes('://')) {
            res.writeHead(302,{Location:config.finale.video}).end(); return;
          }
          video(req,res,config.finale.video); return;
        }
        if (path === '/admin' && !await session(req.headers.cookie)) {
          res.writeHead(303,{Location:prefix + '/login'}).end(); return;
        }
        const file = assets.get(path);
        if (file) { res.writeHead(200,{'Content-Type':file.type}).end(file.data); return; }
      } else if (req.method === 'POST') {
        if (path === '/api/presence') {
          await presence(await body(req));json(res,200,{ok:true});return;
        }
        if (path === '/api/start') {
          const data=await body(req);
          await visitStart(config,data.generation);
          json(res,200,{ok:true}); return;
        }
        if (path === '/api/login') {
          const data = await body(req);
          const ip = req.socket.remoteAddress || '';
          const count = attempts.get(ip) || 0;
          if (count >= 20) throw new HttpError(429,'Попробуйте ещё раз через минуту.');
          attempts.set(ip,count+1);
          if (typeof data.login !== 'string' || typeof data.password !== 'string' || data.password.length > 256)
            throw new HttpError(400,'Укажите логин и пароль.');
          const token = await loginAdmin(data.login,data.password);
          if (!token) throw new HttpError(401,'Неверный логин или пароль.');
          res.setHeader('Set-Cookie',sessionCookie(token,28800,basePath + '/'));
          json(res,200,{ok:true}); return;
        }
        if (path === '/api/admin/command' || path === '/api/logout') {
          const who = await session(req.headers.cookie);
          if (!who) throw new HttpError(401,'Войдите в панель администратора.');
          const data = await body(req);
          if (path === '/api/logout') {
            await logout(req.headers.cookie);
            res.setHeader('Set-Cookie',sessionCookie('',0,basePath + '/'));
          } else {
            const {requestId,...command} = data;
            await applyCommand(config,who,requestId,command);
          }
          json(res,200,{ok:true}); return;
        }
      } else { res.writeHead(405,{Allow:'GET, HEAD, POST'}).end(); return; }
      throw new HttpError(404,'Страница не найдена.');
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      json(res,error instanceof HttpError ? error.status : 500,{error:error instanceof HttpError ? error.message : 'Ошибка сервера.'});
    }
  }
  server.once('close',() => clearInterval(reset));
  return server;
}
