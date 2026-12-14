/**
 * Job da régua — dispara os lembretes devidos e reprocessa os atrasados.
 *
 * Garantias (idempotência reforçada na auditoria 14/12):
 * - Lembretes persistidos com status: na subida, o job reprocessa tudo que
 *   ficou pendente/falhou (nunca perde um disparo por reinício).
 * - Claim atômico ANTES do envio (status `enviando` + lease): crash entre
 *   envio e marcação ou duas instâncias não duplicam em silêncio — quem
 *   perde o claim não envia; lease expirado (processo morto) libera retry.
 *   Resíduo honesto: WhatsApp não tem chave de idempotência, então crash
 *   exatamente entre o provedor aceitar e a marcação ainda pode gerar um
 *   reenvio após o lease — janela mínima, não mais o comportamento normal.
 * - Falha tem teto de tentativas com backoff exponencial; item pulado
 *   (cobrança paga/cancelada) vira status `pulado`, nunca `enviado`.
 * - O link do portal é ROTACIONADO a cada lembrete (token guardado só como
 *   hash): o link novo vai na mensagem e o anterior morre.
 * - Só envia se a cobrança ainda estiver a receber/atrasada no momento do
 *   envio (se o cliente já pagou ou o dono cancelou, pula).
 * - Intervalo entre mensagens (2 s) para manter o volume baixo e humano.
 * - Sem log de conteúdo de mensagem com valor/dado pessoal: só metadados.
 */
import { toISODate } from '../services/billing.js';
import { buildReminderMessage } from '../services/reminders.js';
import type { Store } from '../store.js';
import type { WhatsAppProvider } from '../services/whatsapp/provider.js';

export interface SweepResult {
  due: number;
  sent: number;
  failed: number;
  skipped: number;
}

const MESSAGE_GAP_MS = 2000;

export async function runReminderSweep(
  store: Store,
  provider: WhatsAppProvider,
  now: Date,
  portalBaseUrl: string,
): Promise<SweepResult> {
  const nowISO = now.toISOString();
  await store.refreshOverdue(toISODate(now));
  const due = await store.listDueReminders(nowISO);
  const result: SweepResult = { due: due.length, sent: 0, failed: 0, skipped: 0 };

  for (const devido of due) {
    // Claim atômico antes de qualquer envio/marcação.
    const lembrete = await store.claimReminder(devido.id, nowISO);
    if (!lembrete) {
      result.skipped += 1; // outro processo reivindicou / backoff / teto
      continue;
    }
    const cobranca = await store.getCobranca(lembrete.cobrancaId);
    if (!cobranca || cobranca.status === 'recebida' || cobranca.status === 'cancelada' || cobranca.status === 'aguardando_confirmacao') {
      result.skipped += 1;
      await store.markReminderSkipped(
        lembrete.id,
        `cobrança ${cobranca ? cobranca.status : 'inexistente'}`,
      );
      continue;
    }
    const cliente = await store.getCliente(cobranca.clienteId);
    if (!cliente) {
      result.skipped += 1;
      await store.markReminderSkipped(lembrete.id, 'cliente inexistente');
      continue;
    }
    try {
      // Token só existe como hash no banco: rotaciona para ter o link
      // desta mensagem (o link anterior é revogado na rotação).
      const token = await store.rotatePortalToken(cobranca.id);
      if (!token) throw new Error('cobrança sumiu durante o lembrete');
      const text = buildReminderMessage({
        clienteNome: cliente.nome,
        descricao: cobranca.descricao,
        amountCents: cobranca.amountCents,
        dueISODate: cobranca.vencimento,
        portalUrl: `${portalBaseUrl}/p/${token}`,
        tipo: lembrete.tipo,
      });
      await provider.send(cliente.whatsapp, text);
      await store.markReminderSent(lembrete.id);
      result.sent += 1;
      await new Promise((resolve) => setTimeout(resolve, MESSAGE_GAP_MS));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'erro desconhecido';
      await store.markReminderFailed(lembrete.id, message, nowISO);
      result.failed += 1;
    }
  }
  return result;
}
