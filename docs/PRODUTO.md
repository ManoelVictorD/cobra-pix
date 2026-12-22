# Produto — cobra-pix

Cobrança Pix com lembrete automático no WhatsApp para MEI — QR Pix, régua de lembretes, portal do cliente, confirmação manual.

## Persona
Quem sente a dor que este projeto resolve, no contexto de uso real
descrito no README. Sem persona inventada além do uso documentado.

## Métrica de sucesso
A tarefa principal conclui sem erro e sem vazamento: suíte verde,
console limpo, demonstração abrindo e fluxo principal executável de
ponta a ponta por um usuário novo seguindo o "Como usar".

## Critérios de aceite
- Fluxo principal funciona como documentado, com estados de erro claros.
- Nenhum dado sai do dispositivo/serviço sem necessidade declarada
  (ver PRIVACY.md quando aplicável).
- Acessível por teclado, com foco visível e movimento reduzido.
- Regressão coberta por teste automatizado no CI.

## Árvore de oportunidade e solução (OST, baseline A131)

North Star registrada nesta passada a partir da métrica de sucesso
existente, como definição registrada e sem telemetria afirmada:
cobranças pagas e confirmadas por mês sem o dono perseguir cliente na
mão.

Resultado buscado: o MEI recebe no prazo sem gastar o dia cobrando no
WhatsApp, e o cliente paga pelo portal com QR Pix sem precisar pedir
chave, valor e vencimento de novo a cada mês.

Oportunidades, da dor documentada:

- Cobrar à mão consome tempo do dono e constrange os dois lados,
  então a cobrança atrasa e o atraso vira inadimplência.
- Cliente que quer pagar perde o código Pix na conversa e adia para
  depois, que não chega.
- Sem régua, o lembrete sai tarde demais ou vira insistência diária
  que queima a relação comercial.
- Confirmar pagamento sem registro mistura quem pagou, quem disse que
  pagou e quem ainda deve.

Soluções comparadas:

| Solução | Veredito | Motivo |
|---|---|---|
| QR Pix gerado localmente, régua de quatro lembretes no WhatsApp, portal do cliente e confirmação manual em um clique (adotada) | Adotada | Automatiza a perseguição sem PSP, sem mensalidade e sem fingir conciliação que não existe |
| Planilha de controle com cobrança manual | Descartada | É o estado atual que perde tempo e dinheiro do MEI |
| Plataforma de cobrança com PSP e conciliação automática | Descartada nesta etapa | Resolve mais, mas cobra mensalidade e exige conta e contrato que o MEI pequeno evita |
| Conciliação automática via API oficial e provedor oficial de WhatsApp | Adiada como evolução v2 documentada | Tira a confirmação manual e o risco de banimento, mas só vale depois de provar uso recorrente da régua |

Teste de suposição da próxima evolução: antes de pagar o custo de
integração oficial, medir se a régua sozinha muda o recebimento.
Hipótese declarada antes de medir: em uso real acompanhado, pelo menos
metade das cobranças vencidas é paga até o lembrete de 3 dias de atraso
sem o dono mandar mensagem manual. Abaixo disso, a evolução prioritária
vira melhorar mensagem e portal, não trocar de provedor.

## Classificação de Kano (baseline A158)

Origem declarada: hipótese fundamentada no uso documentado no README,
sem amostra de MEIs e sem nenhum coeficiente de satisfação ou de
insatisfação inventado. Coeficiente só entra quando o par de perguntas
funcional e disfuncional for aplicado a amostra real.

| Funcionalidade | Classe | Justificativa |
|---|---|---|
| QR Pix e código copia e cola corretos por cobrança | Obrigatória | Código errado cobra de quem não deve ou não cobra ninguém |
| Régua de lembretes persistida, sem duplicar após reinício | Obrigatória | Lembrete duplicado constrange e lembrete perdido volta à perseguição manual |
| Confirmação manual do dono antes de dar como recebida | Obrigatória | Sem conciliação automática, marcar pago no clique do cliente seria fingir prova |
| Portal do cliente com valor, vencimento e botão já paguei | Desempenho | Quanto menos atrito para pagar, menos atraso por esquecimento |
| Painel a receber, atrasado e recebido por cliente e mês | Desempenho | Mostra onde o dinheiro está preso sem abrir planilha |
| Cobrança recorrente que gera a próxima ao confirmar | Atrativa | Mensalidade se renova sozinha e o dono só confere |
| Exportação em CSV com teto declarado | Atrativa | Leva o controle para a contabilidade sem retrabalho |
| Rotação e revogação do link do portal | Indiferente para a maioria | Importa no vazamento raro, não no uso de todo mês |
| Disparo em massa para lista comprada | Reversa | Queima o número, viola a proposta de régua contida e aproxima o produto de spam |
| Guardar saldo ou intermediar o dinheiro do cliente | Reversa | Virar intermediário financeiro muda o risco e a obrigação legal do produto |

Regra de lançamento: funcionalidade obrigatória incompleta reprova o
lançamento. Indiferente ou reversa não entra sem justificativa
registrada neste documento.
