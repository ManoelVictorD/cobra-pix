/** Validação Zod de tudo que entra pela API. Dinheiro sempre em centavos. */
import { z } from 'zod';

export const clienteSchema = z.object({
  nome: z.string().trim().min(1, 'Nome é obrigatório').max(120),
  whatsapp: z
    .string()
    .trim()
    .regex(/^\+?\d[\d\s()-]{7,18}$/, 'WhatsApp inválido: use DDD + número'),
  email: z.string().trim().email('E-mail inválido').max(160).optional().nullable(),
});

export const cobrancaSchema = z.object({
  clienteId: z.string().uuid('clienteId inválido'),
  descricao: z.string().trim().min(1, 'Descrição é obrigatória').max(200),
  amountCents: z.number().int('Valor deve ser em centavos inteiros').positive('Valor deve ser maior que zero'),
  vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Vencimento deve ser YYYY-MM-DD'),
  frequencia: z.enum(['avulsa', 'semanal', 'mensal']),
});

export const loginSchema = z.object({
  email: z.string().trim().email('E-mail inválido'),
  password: z.string().min(1, 'Senha é obrigatória'),
});

export const paidClaimSchema = z.object({
  receiptText: z.string().trim().max(500).optional(),
});

export const uuidParam = z.string().uuid();

export const listCobrancasQuerySchema = z.object({
  status: z.enum(['a_receber', 'aguardando_confirmacao', 'recebida', 'atrasada', 'cancelada']).optional(),
  clienteId: z.string().uuid('clienteId inválido').optional(),
  mes: z.string().regex(/^\d{4}-\d{2}$/, 'mes deve ser YYYY-MM').optional(),
});

export const portalTokenParam = z.string().regex(/^[0-9a-f]{32}$/, 'Token inválido');
