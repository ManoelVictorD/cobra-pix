/**
 * Builder de BR Code (payload Pix, padrão EMV) — implementação própria,
 * sem PSP e sem dependência externa de Pix.
 *
 * Campos (Manual de Padrões do Pix — BCB):
 *  00 Payload Format Indicator ......... "01"
 *  26 Merchant Account Information ..... 00 GUI "br.gov.bcb.pix" + 01 chave Pix
 *  52 Merchant Category Code ........... "0000"
 *  53 Transaction Currency ............. "986" (BRL)
 *  54 Transaction Amount ............... valor com 2 casas, ponto decimal
 *  58 Country Code ..................... "BR"
 *  59 Merchant Name .................... até 25 caracteres
 *  60 Merchant City .................... até 15 caracteres
 *  62 Additional Data Field ............ 05 txid (referência fixa da cobrança)
 *  63 CRC16 ............................ CRC16-CCITT (polinômio 0x1021, init 0xFFFF)
 *
 * O BR Code do cobra-pix é ESTÁTICO: não há txid dinâmico nem PSP na v1.
 * O txid aqui é apenas a referência fixa da cobrança (ex.: "CPX-abc123"),
 * para o dono identificar o pagamento no extrato. A confirmação continua
 * manual (ver docs/architecture.md).
 */

export interface BrCodeInput {
  /** Chave Pix do recebedor (CPF, CNPJ, e-mail, telefone ou aleatória). */
  pixKey: string;
  /** Nome do recebedor como aparece no QR (até 25 caracteres). */
  receiverName: string;
  /** Cidade do recebedor (até 15 caracteres). */
  city: string;
  /** Valor em centavos inteiros. Deve ser > 0. */
  amountCents: number;
  /** Referência fixa da cobrança, 1–25 caracteres alfanuméricos. */
  txid: string;
}

const TXID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,24}$/;

/** CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF). Vetor conhecido: "123456789" -> "29B1". */
export function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  const bytes = Buffer.from(payload, 'utf8');
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Um campo TLV: ID (2 dígitos) + tamanho em bytes (2 dígitos) + valor. */
export function tlv(id: string, value: string): string {
  const length = Buffer.byteLength(value, 'utf8');
  if (length > 99) throw new Error(`Campo ${id} excede 99 bytes`);
  return `${id}${String(length).padStart(2, '0')}${value}`;
}

function truncateBytes(value: string, maxBytes: number): string {
  // O tamanho do campo EMV é em bytes — cortar por caracteres quebra com acentos.
  let result = value;
  while (Buffer.byteLength(result, 'utf8') > maxBytes) {
    result = result.slice(0, -1);
  }
  return result;
}

export function validateBrCodeInput(input: BrCodeInput): void {
  // O limite é em BYTES (gap 6.5): chave de 77 caracteres multibyte
  // estourava o TLV de 99 bytes do campo 26 e virava erro 500.
  if (!input.pixKey || Buffer.byteLength(input.pixKey, 'utf8') > 77) {
    throw new Error('Chave Pix inválida: deve ter entre 1 e 77 bytes');
  }
  if (!input.receiverName || input.receiverName.trim().length === 0) {
    throw new Error('Nome do recebedor é obrigatório');
  }
  if (!input.city || input.city.trim().length === 0) {
    throw new Error('Cidade do recebedor é obrigatória');
  }
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new Error('Valor deve ser um inteiro positivo em centavos');
  }
  if (!TXID_RE.test(input.txid)) {
    throw new Error('txid inválido: 1–25 caracteres, letras, números e hífen');
  }
}

export function buildBrCode(input: BrCodeInput): string {
  validateBrCodeInput(input);
  const amount = (input.amountCents / 100).toFixed(2);
  const gui = tlv('00', 'br.gov.bcb.pix') + tlv('01', input.pixKey);
  const payloadWithoutCrc =
    tlv('00', '01') +
    tlv('26', gui) +
    tlv('52', '0000') +
    tlv('53', '986') +
    tlv('54', amount) +
    tlv('58', 'BR') +
    tlv('59', truncateBytes(input.receiverName, 25)) +
    tlv('60', truncateBytes(input.city, 15)) +
    tlv('62', tlv('05', input.txid)) +
    '6304';
  return payloadWithoutCrc + crc16Ccitt(payloadWithoutCrc);
}

/** Decodifica os campos de nível superior de um BR Code (útil para testes e debug). */
export function decodeBrCode(brcode: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const buf = Buffer.from(brcode, 'utf8');
  let i = 0;
  while (i + 4 <= buf.length) {
    const id = buf.subarray(i, i + 2).toString('utf8');
    const len = parseInt(buf.subarray(i + 2, i + 4).toString('utf8'), 10);
    if (Number.isNaN(len) || len < 0 || i + 4 + len > buf.length) break; // len negativo (ex.: '-9') faria o cursor andar para trás e travar o parser
    fields[id] = buf.subarray(i + 4, i + 4 + len).toString('utf8');
    i += 4 + len;
  }
  return fields;
}

/** Verifica se o CRC16 do payload confere (o QR é legível por um app de banco). */
export function verifyBrCode(brcode: string): boolean {
  if (brcode.length < 8 || !brcode.endsWith(brcode.slice(-4))) return false;
  const withoutCrc = brcode.slice(0, -4);
  return crc16Ccitt(withoutCrc) === brcode.slice(-4);
}
