# Changelog — cobra-pix

## 2026-12-18

- Acessibilidade (20/12/2026): skip link real no HTML servido, com âncora para o conteúdo principal focável; a verificação de teclado agora exige a âncora e o alvo, não só a classe no CSS.
- ESP-04: CSP por header (Helmet) confirmada restritiva; teste de regressão agora trava `script-src 'self'` sem unsafe-inline/eval e `object-src 'none'`.

## 2026-12-15

- Auditoria quíntupla pós-publicação: correções de segurança, honestidade da matriz de testes (A65) e CODEOWNERS (A70) aplicadas; gaps nomeados seguem na matriz, sem declaração de conformidade.
