import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { pool } from './db.ts';

const derive = promisify(scrypt);
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function addAdmin(login: string) {
  if (!/^[a-zA-Z0-9_.-]{1,48}$/.test(login)) throw Error('Логин: от 1 до 48 латинских букв, цифр или символов _.-');
  const password = randomBytes(18).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64) as Buffer;
  await pool.query('INSERT INTO admins(login,password_hash) VALUES ($1,$2)', [login, salt + ':' + key.toString('hex')]);
  return password;
}

export async function loginAdmin(login: string, password: string) {
  const data = await pool.query('SELECT password_hash FROM admins WHERE login=$1', [login]);
  const [salt, key] = (data.rows[0]?.password_hash || '00000000000000000000000000000000:' + '00'.repeat(64)).split(':');
  const derived = await derive(password, salt, 64) as Buffer;
  if (!timingSafeEqual(Buffer.from(key, 'hex'), derived) || !data.rowCount) return null;
  const token = randomBytes(32).toString('hex');
  await pool.query("DELETE FROM sessions WHERE expires_at <= now()");
  await pool.query("INSERT INTO sessions VALUES ($1,$2,now() + interval '8 hours')", [hash(token), login]);
  return token;
}
function tokenHash(cookie = '') {
  const token = /(?:^|;\s*)ny_session=([a-f0-9]{64})(?:;|$)/.exec(cookie)?.[1];
  return token ? hash(token) : null;
}
export async function session(cookie?: string): Promise<string | null> {
  const key = tokenHash(cookie);
  if (!key) return null;
  const result = await pool.query('SELECT login FROM sessions WHERE token_hash=$1 AND expires_at>now()', [key]);
  return result.rows[0]?.login ?? null;
}
export async function logout(cookie?: string) {
  await pool.query('DELETE FROM sessions WHERE token_hash=$1', [tokenHash(cookie)]);
}
export function sessionCookie(token: string, age: number, path = '/') {
  return 'ny_session=' + token + '; HttpOnly; SameSite=Strict; Path=' + path + '; Max-Age=' + age +
    (process.env.COOKIE_SECURE === 'true' ? '; Secure' : '');
}
