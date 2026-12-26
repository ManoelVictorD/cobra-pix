# SLO e recuperação — cobra-pix

- **Objetivo:** demonstração/serviço disponível e íntegro; orçamento
  de erro mensal de 1% das verificações de uptime (quando há uptime).
- **Detecção:** workflow de uptime/console do CI; falha abre alerta e
  só fecha com recuperação verificada, nunca por silêncio.
- **Recuperação:** rollback pela release anterior (docs/ROLLBACK.md);
  dado local do usuário não é tocado pela recuperação.
- **Revisão:** SLO e orçamento revistos a cada rotação de especialistas.

## Orçamento de erro e consequência (ESP-10, 2026-12-26)

O serviço medido aqui é o que o MEI sente no bolso: portal do cliente
abrindo pelo link, QR Pix gerado e régua de lembretes disparando nos
quatro momentos. SLO: 99,5% das verificações horárias de `/health` e
de abertura de portal de teste em janela móvel de 30 dias, e nenhum
lembrete vencido sem tentativa registrada por mais de 24 horas.
O orçamento é de 0,5% das verificações da janela. Estourado o
orçamento, param as mudanças de funcionalidade e de régua: só entra
correção urgente nomeada pelo mantenedor (falha que impede cobrar ou
confirmar recebimento) e correção de segurança, até a janela voltar
para dentro do orçamento por sete dias seguidos. Quem declara o
estouro e quem libera a retomada é o mantenedor, com registro no
documento de incidente. Lembrete duplicado para cliente não é item
de orçamento: é incidente, porque cobra quem já pagou.
