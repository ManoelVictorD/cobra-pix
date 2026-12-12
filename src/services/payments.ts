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

/**
 * O dono confirma o recebimento. Cria a próxima cobrança se for recorrente.
 * Retorna null se a cobrança já não estava confirmável (confirmação dupla
 * simultânea — gap 6.2: a transição condicional garante um vencedor só,
 * sem recorrência duplicada).
 */
export async function confirmPayment(
  deps: PaymentDeps,
  cobranca: Cobranca,
  confirmedBy: string,
): Promise<{ confirmed: Cobranca; next: Cobranca | null } | null> {
  const now = new Date().toISOString();
  const nextDue = nextDueDate(cobranca.vencimento, cobranca.frequencia);
  let next: {
    data: Omit<Cobranca, 'id' | 'createdAt'>;
    reminders: Record<string, string>;
  } | null = null;
  if (nextDue) {
    const txid = chargeTxid(`${cobranca.id}-n`);
    next = {
      data: {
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
      },
      reminders: reminderSchedule(nextDue),
    };
  }
  return deps.store.confirmChargeAtomic({
    id: cobranca.id,
    paidAt: now,
    confirmedBy,
    amountCents: cobranca.amountCents,
    next,
  });
}
