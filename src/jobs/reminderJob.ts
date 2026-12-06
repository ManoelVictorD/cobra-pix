/**
 * Job da régua — dispara os lembretes devidos e reprocessa os atrasados.
 *
 * Garantias:
 * - Lembretes persistidos com status: na subida, o job reprocessa tudo que
 *   ficou pendente/falhou (nunca perde um disparo por reinício).
 * - Idempotência: só envia lembrete `pendente`/`falhou` com scheduled_at <= agora;
 *   ao enviar, marca `enviado` — o mesmo lembrete nunca é enviado duas vezes.
 * - Só envia se a cobrança ainda estiver a receber/atrasada no momento do
 *   envio (se o cliente já pagou ou o dono cancelou, pula silenciosamente).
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

  for (const lembrete of due) {
    const cobranca = await store.getCobranca(lembrete.cobrancaId);
    if (!cobranca || cobranca.status === 'recebida' || cobranca.status === 'cancelada' || cobranca.status === 'aguardando_confirmacao') {
      // Cobrança paga/cancelada: o lembrete não faz mais sentido — descarta sem enviar.
      result.skipped += 1;
      await store.markReminderSent(lembrete.id);
      continue;
    }
    const cliente = await store.getCliente(cobranca.clienteId);
    if (!cliente) {
      result.skipped += 1;
      await store.markReminderSent(lembrete.id);
      continue;
    }
    try {
      const text = buildReminderMessage({
        clienteNome: cliente.nome,
        descricao: cobranca.descricao,
        amountCents: cobranca.amountCents,
        dueISODate: cobranca.vencimento,
        portalUrl: `${portalBaseUrl}/p/${cobranca.portalToken}`,
        tipo: lembrete.tipo,
      });
      await provider.send(cliente.whatsapp, text);
      await store.markReminderSent(lembrete.id);
      result.sent += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'erro desconhecido';
      await store.markReminderFailed(lembrete.id, message);
      result.failed += 1;
    }
    if (result.sent > 0) {
      await new Promise((resolve) => setTimeout(resolve, MESSAGE_GAP_MS));
    }
  }
  return result;
}
