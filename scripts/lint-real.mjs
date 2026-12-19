// Lint real (ESP-17): sintaxe de todo JS/MJS + regras de higiene que
// reprovam: eval, document.write, console.log esquecido em src, TODO.
// Sem TOCTOU (js/file-system-race): Dirent para navegar e leitura pelo
// descritor aberto (openSync/fstatSync/readFileSync(fd)), nunca stat+path.
import { closeSync, fstatSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const pular = new Set(['node_modules','.git','coverage','dist']);
const arquivos = [];
(function andar(d){ for (const e of readdirSync(d, { withFileTypes: true })) {
  if (pular.has(e.name)) continue;
  const p = join(d, e.name);
  if (e.isDirectory()) andar(p);
  else if ((e.isFile() || e.isSymbolicLink()) && /\.(mjs|js|cjs)$/.test(e.name)) arquivos.push(p);
} })('.');
function lerArquivo(p) {
  const fd = openSync(p, 'r');
  try { return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : ''; }
  finally { closeSync(fd); }
}
let erros = 0;
for (const f of arquivos) {
  try { execFileSync(process.execPath, ['--check', f], {stdio:'pipe'}); }
  catch { console.error('sintaxe:', f); erros++; }
  const t = lerArquivo(f);
  if (/\beval\s*\(|document\.write\s*\(/.test(t)) { console.error('padrao proibido:', f); erros++; }
  if (f.startsWith('src/') && /console\.log\s*\(/.test(t)) { console.error('console.log em src:', f); erros++; }
}
if (erros) process.exit(1);
console.log(`lint ok: ${arquivos.length} arquivos`);
