/**
 * Confirmação manual de pagamento (decisão travada da v1 — sem PSP).
 *
 * Fluxo:
 *  1. Cliente paga o QR no app do banco e toca "Já paguei" no portal
 *     (pode anexar o comprovante como texto/link).
 *  2. Cobrança vai para `aguardando_confirmacao` e a régua para.
 *  3. O dono confere o dinheiro na conta e confirma com 1 clique
 *     -> status `recebida` + comprovante registrado.
 *  4. Se a cobrança é recorrente, a próxima é criada automaticamente.
 *
 * Não há conciliação automática na v1 — é a expansão da v2 (ver Roadmap).
 */
import { buildBrCode } from '../brcode.js';
import { chargeTxid, nextDueDate, reminderSchedule } from './billing.js';
import type { Cobranca, Store } from '../store.js';
import { newPortalToken } from '../store.js';

export interface PaymentDeps {
  store: Store;
  pixKey: string;
  pixReceiverName: string;
  pixCity: string;
}

/** O dono confirma o recebimento. Cria a próxima cobrança se for recorrente. */
export async function confirmPayment(
  deps: PaymentDeps,
  cobranca: Cobranca,
  confirmedBy: string,
): Promise<{ confirmed: Cobranca; next: Cobranca | null }> {
  const now = new Date().toISOString();
  const confirmed = await deps.store.updateCobranca(cobranca.id, {
    status: 'recebida',
    paidAt: now,
    paidConfirmedBy: confirmedBy,
  });
  if (!confirmed) throw new Error('Cobrança não encontrada');
  await deps.store.addEvento('pagamento.confirmado', cobranca.id, {
    confirmedBy,
    amountCents: cobranca.amountCents,
  });

  let next: Cobranca | null = null;
  const nextDue = nextDueDate(cobranca.vencimento, cobranca.frequencia);
  if (nextDue) {
    const txid = chargeTxid(`${cobranca.id}-n`);
    next = await deps.store.createCobranca({
      clienteId: cobranca.clienteId,
      descricao: cobranca.descricao,
      amountCents: cobranca.amountCents,
      vencimento: nextDue,
      frequencia: cobranca.frequencia,
      status: 'a_receber',
      brcode: buildBrCode({
        pixKey: deps.pixKey,
        receiverName: deps.pixReceiverName,
        city: deps.pixCity,
        amountCents: cobranca.amountCents,
        txid,
      }),
      portalToken: newPortalToken(),
    });
    await deps.store.scheduleReminders(next.id, reminderSchedule(nextDue));
    await deps.store.addEvento('cobranca.criada', next.id, {
      recorrenciaDe: cobranca.id,
      vencimento: nextDue,
    });
  }
  return { confirmed, next };
}
