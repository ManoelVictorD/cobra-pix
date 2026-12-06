/** Gera um hash Argon2 da senha de admin para colar em ADMIN_PASSWORD_HASH. */
import * as readline from 'node:readline';
import { hashPassword } from '../auth.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question('Senha do admin: ', async (password) => {
  rl.close();
  if (!password) {
    console.error('Senha vazia — nada gerado.');
    process.exit(1);
  }
  if (password.length < 12) {
    console.error('Senha muito curta — use ao menos 12 caracteres (B1).');
    process.exit(1);
  }
  const hash = await hashPassword(password);
  console.log(`\nCole no .env:\nADMIN_PASSWORD_HASH=${hash}\n`);
});
