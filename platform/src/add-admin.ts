import { addAdmin } from './auth.ts';
import { pool } from './db.ts';

try {
  const login = process.argv[2] || '';
  const password = await addAdmin(login);
  console.log('Логин: ' + login + '\nПароль: ' + password);
} catch (error) {
  console.error(error.code === '23505' ? 'Этот логин уже занят.' : error.message);
  process.exitCode = 1;
} finally { await pool.end(); }
