/**
 * Normalização/validação do WhatsApp — regra ÚNICA (auditoria 14/12):
 * o cadastro valida com a mesma regra do provedor de envio, então cliente
 * com número impossível para envio nem nasce (antes só falhava no lembrete).
 *
 * E.164 brasileiro: só dígitos, com DDI 55. 10–11 dígitos é número LOCAL
 * (DDD + número) — inclusive DDD 55, que não é confundido com DDI.
 * 12–13 dígitos só é aceito já com DDI 55. DDD precisa existir (11–99,
 * sem zero à esquerda) e celular de 11 dígitos começa com 9 após o DDD.
 */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  let local: string;
  if (digits.length === 10 || digits.length === 11) {
    local = digits;
  } else if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    local = digits.slice(2);
  } else {
    throw new Error('WhatsApp inválido: esperado DDD + número (ex.: 31999999999)');
  }
  const ddd = Number(local.slice(0, 2));
  if (ddd < 11 || ddd > 99 || local[1] === '0') {
    throw new Error('WhatsApp inválido: DDD inexistente');
  }
  if (local.length === 11 && local[2] !== '9') {
    throw new Error('WhatsApp inválido: celular de 11 dígitos começa com 9 após o DDD');
  }
  return `55${local}`;
}

export function isValidPhone(raw: string): boolean {
  try {
    normalizePhone(raw);
    return true;
  } catch {
    return false;
  }
}
