/**
 * Provedor WhatsApp — abstração obrigatória.
 *
 * A v1 usa a API não oficial (Baileys). A troca para a API oficial da Meta
 * (Cloud API) é só mudar WHATSAPP_PROVIDER=cloud — ver docs/whatsapp-evolucao.md.
 *
 * Risco de banimento (API não oficial): mitigações na v1 — número DEDICADO,
 * volume baixo e humano (só os 4 lembretes da régua), intervalo entre
 * mensagens, nenhuma mensagem fora da régua.
 */

export interface WhatsAppProvider {
  readonly kind: string;
  send(to: string, text: string): Promise<void>;
}

/**
 * Normaliza o WhatsApp para E.164 brasileiro: só dígitos, com DDI 55.
 * Gap 6.5: 10–11 dígitos é número LOCAL (DDD + número) — inclusive DDD 55,
 * que antes era confundido com DDI e mandava para o destinatário errado.
 * 12–13 dígitos só é aceito já com DDI 55.
 */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    return digits;
  }
  throw new Error('WhatsApp inválido: esperado DDD + número (ex.: 31999999999)');
}

export interface ProviderOptions {
  cloudToken?: string;
  phoneNumberId?: string;
  baileysAuthDir?: string;
}

/** Baileys — API não oficial do WhatsApp. Import dinâmico: quem não usa Baileys não paga o custo. */
export class BaileysProvider implements WhatsAppProvider {
  readonly kind = 'baileys';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sock: any = null;
  private connecting: Promise<void> | null = null;

  constructor(private authDir: string) {}

  private async connect(): Promise<void> {
    if (this.sock) return;
    if (!this.connecting) {
      this.connecting = (async () => {
        // Baileys 7.2.0 pinado — nunca `latest`. O 6.7.24 trazia `libsignal`
        // por URL git crua (proibido pela baseline A36 v2.6); o 7.2.0 usa
        // `libsignal` ^7.0.1 do registro npm. API usada aqui (default export,
        // useMultiFileAuthState, sock.ev, sendMessage) verificada no 7.2.0.
        const baileys = await import('@whiskeysockets/baileys');
        const { useMultiFileAuthState } = baileys;
        const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
        const sock = baileys.default({
          auth: state,
          printQRInTerminal: true,
          browser: ['cobra-pix', 'Chrome', '1.0.0'],
        });
        sock.ev.on('creds.update', saveCreds);
        sock.ev.on('connection.update', (update: { connection?: string; lastDisconnect?: { error?: Error } }) => {
          if (update.connection === 'open') {
            // Conexão pronta; sessão persistida em BAILEYS_AUTH_DIR (volume Docker).
          } else if (update.connection === 'close') {
            this.sock = null;
            this.connecting = null;
          }
        });
        this.sock = sock;
      })();
    }
    await this.connecting;
  }

  async send(to: string, text: string): Promise<void> {
    await this.connect();
    const jid = `${normalizePhone(to)}@s.whatsapp.net`;
    // Aguarda a conexão abrir (até 30 s) antes de enviar.
    const started = Date.now();
    while (!this.sock?.user && Date.now() - started < 30_000) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!this.sock?.user) {
      throw new Error('WhatsApp não conectado: escaneie o QR no log do servidor para parear');
    }
    await this.sock.sendMessage(jid, { text });
  }
}

/** Cloud API oficial da Meta — esqueleto funcional da evolução (v2). */
export class CloudApiProvider implements WhatsAppProvider {
  readonly kind = 'cloud';

  constructor(private token: string, private phoneNumberId: string) {
    if (!token || !phoneNumberId) {
      throw new Error(
        'Cloud API não configurada: defina WHATSAPP_CLOUD_TOKEN e WHATSAPP_PHONE_NUMBER_ID (ver docs/whatsapp-evolucao.md)',
      );
    }
    // O id vai interpolado na URL: só dígitos (gap 6.5).
    if (!/^\d{5,20}$/.test(phoneNumberId)) {
      throw new Error('WHATSAPP_PHONE_NUMBER_ID inválido: esperado só dígitos');
    }
  }

  async send(to: string, text: string): Promise<void> {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${this.phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: normalizePhone(to),
          type: 'text',
          text: { body: text },
        }),
        // Timeout (gap 6.5): a Cloud API travada não trava a régua.
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`Cloud API falhou (HTTP ${res.status}): ${detail.slice(0, 200)}`);
    }
  }
}

/** Provedor de desenvolvimento — só escreve no log, nunca envia. */
export class LogProvider implements WhatsAppProvider {
  readonly kind = 'log';
  async send(to: string, text: string): Promise<void> {
    // Intencional: em desenvolvimento a mensagem vai para o log, sem envio.
    // Sem dado pessoal no log (A11): telefone mascarado e só o tamanho do
    // texto — nunca o conteúdo (nome/descrição da cobrança).
    const masked = to.length > 4 ? `***${to.slice(-4)}` : '***';
    console.log(`[whatsapp:log] para=${masked} (${text.length} caracteres, não enviado — provedor de desenvolvimento)`);
  }
}

export function createProvider(kind: string, options: ProviderOptions): WhatsAppProvider {
  switch (kind) {
    case 'baileys':
      return new BaileysProvider(options.baileysAuthDir ?? './data/baileys-auth');
    case 'cloud':
      return new CloudApiProvider(options.cloudToken ?? '', options.phoneNumberId ?? '');
    case 'log':
      return new LogProvider();
    default:
      throw new Error(`WHATSAPP_PROVIDER desconhecido: ${kind}`);
  }
}
