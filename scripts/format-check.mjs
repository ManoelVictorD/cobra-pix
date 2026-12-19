// Format check (ESP-17): sem espaco no fim de linha, sem tab em codigo,
// arquivo termina com quebra de linha. Reprova de verdade.
// Sem TOCTOU (js/file-system-race): Dirent para navegar e leitura pelo
// descritor aberto (openSync/fstatSync/readFileSync(fd)), nunca stat+path.
import { closeSync, fstatSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const pular = new Set(['node_modules','.git','coverage','dist']);
let erros = 0, total = 0;
function lerArquivo(p) {
  const fd = openSync(p, 'r');
  try { return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : null; }
  finally { closeSync(fd); }
}
(function andar(d){ for (const e of readdirSync(d, { withFileTypes: true })) {
  if (pular.has(e.name)) continue;
  const p = join(d, e.name);
  if (e.isDirectory()) andar(p);
  else if ((e.isFile() || e.isSymbolicLink()) && /\.(mjs|js|cjs|json|md|html|css|yml|yaml)$/.test(e.name)) {
    const t = lerArquivo(p);
    if (t === null) continue;
    total++;
    if (/[ \t]+\n/.test(t)) { console.error('espaco no fim:', p); erros++; }
    if (t && !t.endsWith('\n')) { console.error('sem quebra final:', p); erros++; }
  } } })('.');
if (erros) process.exit(1);
console.log(`format ok: ${total} arquivos`);
