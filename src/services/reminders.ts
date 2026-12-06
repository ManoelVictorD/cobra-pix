/**
 * Régua de lembretes no WhatsApp.
 *
 * Mensagens curtas, humanas e só dentro da régua: nunca disparo em massa,
 * nunca fora dos 4 momentos. O texto leva o valor, o vencimento e o link do
 * portal (onde está o QR Pix). Nenhum dado sensível além do necessário.
 */
import { formatBRL, formatDateBR } from '../money.js';
import type { ReminderType } from './billing.js';

export interface ReminderMessageInput {
  clienteNome: string;
  descricao: string;
  amountCents: number;
  dueISODate: string;
  portalUrl: string;
  tipo: ReminderType;
}

const HEADERS: Record<ReminderType, string> = {
  antes3d: 'Lembrete: sua cobrança vence em 3 dias',
  vencimento: 'Hoje é o vencimento da sua cobrança',
  atraso3d: 'Sua cobrança venceu há 3 dias',
  atraso7d: 'Sua cobrança está atrasada há 7 dias',
};

export function buildReminderMessage(input: ReminderMessageInput): string {
  const lines = [
    `Olá, ${input.clienteNome}!`,
    '',
    `${HEADERS[input.tipo]}:`,
    `• ${input.descricao}`,
    `• Valor: ${formatBRL(input.amountCents)}`,
    `• Vencimento: ${formatDateBR(input.dueISODate)}`,
    '',
    'Pague pelo Pix usando o QR Code neste link:',
    input.portalUrl,
    '',
    'Depois de pagar, toque em "Já paguei" no mesmo link para avisar.',
    'Obrigado!',
  ];
  return lines.join('\n');
}
