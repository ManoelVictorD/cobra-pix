/** Validação Zod de tudo que entra pela API. Dinheiro sempre em centavos.
 * Teto de amountCents = teto do `amount_cents INTEGER` (2.147.483.647):
 * valor válido na API nunca vira erro 500 no banco (auditoria 14/12). */
import { z } from 'zod';
import { normalizePhone } from './services/phone.js';

export const clienteSchema = z.object({
  nome: z.string().trim().min(1, 'Nome é obrigatório').max(120),
  // Mesma regra do provedor de envio (14/12): valida E normaliza no
  // cadastro — cliente com WhatsApp impossível nem nasce.
  whatsapp: z
    .string()
    .trim()
    .max(20)
    .transform((valor, ctx) => {
      try {
        return normalizePhone(valor);
      } catch {
        ctx.addIssue({
          code: 'custom',
          message: 'WhatsApp inválido: use DDD + número (ex.: 31999999999)',
        });
        return z.NEVER;
      }
    }),
  email: z.string().trim().email('E-mail inválido').max(160).optional().nullable(),
});

/** Valida que a string é uma data de calendário real (YYYY-MM-DD). O regex
 * sozinho aceitava "2026-13-45": o `Date` do JS rola o mês/dia para frente
 * em silêncio e a régua de lembretes era agendada para a data errada.
 * Achado do teste adversário (A21, 2026-12-07). */
function isRealDate(value: string): boolean {
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}

export const cobrancaSchema = z.object({
  clienteId: z.string().uuid('clienteId inválido'),
  descricao: z.string().trim().min(1, 'Descrição é obrigatória').max(200),
  // Teto do INTEGER do banco (14/12): a vírgula fica antes do comentário —
  // dentro dele ela some e o arquivo nem parseia (CI 14/12).
  amountCents: z.number().int('Valor deve ser em centavos inteiros').positive('Valor deve ser maior que zero').max(2_147_483_647, 'Valor excede o máximo permitido'),
  vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Vencimento deve ser YYYY-MM-DD').refine(isRealDate, 'Vencimento deve ser uma data válida'),
  frequencia: z.enum(['avulsa', 'semanal', 'mensal']),
});

export const loginSchema = z.object({
  email: z.string().trim().email('E-mail inválido').max(160),
  // Teto de tamanho (gap 6.4): senha gigante não vai ao Argon2 nem vira
  // chave eterna no limitador.
  password: z.string().min(1, 'Senha é obrigatória').max(128),
});

export const paidClaimSchema = z.object({
  receiptText: z.string().trim().max(500).optional(),
});

export const uuidParam = z.string().uuid();

export const listCobrancasQuerySchema = z.object({
  status: z.enum(['a_receber', 'aguardando_confirmacao', 'recebida', 'atrasada', 'cancelada']).optional(),
  clienteId: z.string().uuid('clienteId inválido').optional(),
  mes: z.string().regex(/^\d{4}-\d{2}$/, 'mes deve ser YYYY-MM').refine((v) => {
    const m = Number(v.slice(5, 7));
    return m >= 1 && m <= 12;
  }, 'mes deve ter mês entre 01 e 12').optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional().default(1000),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
});

export const portalTokenParam = z.string().regex(/^[0-9a-f]{32}$/, 'Token inválido');

/** Paginação limitada das listas (nunca devolve a tabela inteira). */
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).optional().default(1000),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
});
