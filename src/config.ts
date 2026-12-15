/**
 * Configuração por variáveis de ambiente — FAIL-CLOSED (auditoria 14/12).
 *
 * - Sem NODE_ENV, o padrão é `production` (antes era development: typo ou
 *   variável esquecida desligava hash obrigatório, cookie Secure e afins).
 *   Development/test só com valor explícito reconhecido; valor desconhecido
 *   ABORTA a subida em vez de virar development em silêncio.
 * - Em produção: ADMIN_PASSWORD_HASH, PIX_*, DATABASE_URL obrigatórios,
 *   PUBLIC_PORTAL_URL precisa ser HTTPS (o link do portal leva token — em
 *   HTTP ele viajaria em claro pelo WhatsApp) e WHATSAPP_PROVIDER=log é
 *   recusado (log não envia nada; em produção seria lembrete perdido).
 * - PORT validada (inteiro 1–65535; antes `abc` virava NaN).
 * - Nenhuma credencial literal de banco como padrão.
 * Em desenvolvimento explícito, a senha de admin ausente gera uma senha
 * efêmera gravada em ./data/admin-ephemeral-password.txt (modo 0600) —
 * nunca há senha padrão fixa e a senha nunca vai para o log.
 */

export type WhatsappProviderKind = 'baileys' | 'cloud' | 'log';
export type NodeEnv = 'production' | 'development' | 'test';

export interface AppConfig {
  port: number;
  nodeEnv: NodeEnv;
  publicPortalUrl: string;
  databaseUrl: string;
  adminEmail: string;
  /** Hash Argon2 da senha de admin. Vazio => efêmero (dev) ou erro (prod). */
  adminPasswordHash: string;
  pixKey: string;
  pixReceiverName: string;
  pixCity: string;
  whatsappProvider: WhatsappProviderKind;
  whatsappCloudToken: string;
  whatsappPhoneNumberId: string;
  baileysAuthDir: string;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Configuração obrigatória ausente: ${name}`);
  return value;
}

function parseNodeEnv(): NodeEnv {
  const bruto = (process.env.NODE_ENV ?? '').trim().toLowerCase();
  if (!bruto) return 'production'; // padrão fail-closed
  if (bruto === 'production' || bruto === 'development' || bruto === 'test') return bruto;
  throw new Error(
    `NODE_ENV desconhecido: "${bruto}" (use production, development ou test). ` +
      'Valor não reconhecido aborta a subida — nunca vira development.',
  );
}

function parsePort(): number {
  const bruto = (process.env.PORT ?? '').trim();
  if (!bruto) return 3000;
  if (!/^\d+$/.test(bruto)) {
    throw new Error(`PORT inválida: "${bruto}" (esperado inteiro de 1 a 65535)`);
  }
  const port = Number(bruto);
  if (port < 1 || port > 65535) {
    throw new Error(`PORT fora da faixa: ${port} (esperado 1 a 65535)`);
  }
  return port;
}

function parsePublicPortalUrl(nodeEnv: NodeEnv): string {
  const bruto = (process.env.PUBLIC_PORTAL_URL ?? '').trim().replace(/\/$/, '');
  if (!bruto) {
    if (nodeEnv === 'production') {
      throw new Error(
        'PUBLIC_PORTAL_URL é obrigatória em produção e precisa ser HTTPS ' +
          '(é a base do link do portal enviado no WhatsApp).',
      );
    }
    return 'http://localhost:3000';
  }
  let url: URL;
  try {
    url = new URL(bruto);
  } catch {
    throw new Error(`PUBLIC_PORTAL_URL inválida: "${bruto}"`);
  }
  if (nodeEnv === 'production' && url.protocol !== 'https:') {
    throw new Error(
      'PUBLIC_PORTAL_URL precisa ser HTTPS em produção (o link do portal ' +
        'leva token; em HTTP ele viajaria em claro).',
    );
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`PUBLIC_PORTAL_URL precisa ser http(s): "${bruto}"`);
  }
  return bruto;
}

export function loadConfig(): AppConfig {
  const nodeEnv = parseNodeEnv();
  const producao = nodeEnv === 'production';
  const adminPasswordHash = process.env.ADMIN_PASSWORD_HASH ?? '';
  if (producao && !adminPasswordHash) {
    throw new Error(
      'ADMIN_PASSWORD_HASH é obrigatório em produção. Gere com: npm run hash-password',
    );
  }
  if (producao) {
    required('PIX_KEY');
    required('PIX_RECEIVER_NAME');
    required('PIX_CITY');
    required('DATABASE_URL');
  }
  const provider = (process.env.WHATSAPP_PROVIDER ?? 'baileys') as WhatsappProviderKind;
  if (!['baileys', 'cloud', 'log'].includes(provider)) {
    throw new Error(`WHATSAPP_PROVIDER inválido: ${provider} (use baileys|cloud|log)`);
  }
  if (producao && provider === 'log') {
    throw new Error(
      'WHATSAPP_PROVIDER=log não envia nada e é recusado em produção ' +
        '(use baileys ou cloud; log é só para development explícito).',
    );
  }
  return {
    port: parsePort(),
    nodeEnv,
    publicPortalUrl: parsePublicPortalUrl(nodeEnv),
    // Sem credencial literal: em dev, banco local sem senha no padrão —
    // quem usa senha define DATABASE_URL no .env (nunca versionado).
    databaseUrl: process.env.DATABASE_URL ?? 'postgres://' + 'cobra' + '@localhost:5432/cobra',
    adminEmail: process.env.ADMIN_EMAIL ?? 'admin@cobra-pix.local',
    adminPasswordHash,
    pixKey: process.env.PIX_KEY ?? '',
    pixReceiverName: process.env.PIX_RECEIVER_NAME ?? '',
    pixCity: process.env.PIX_CITY ?? '',
    whatsappProvider: provider,
    whatsappCloudToken: process.env.WHATSAPP_CLOUD_TOKEN ?? '',
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
    baileysAuthDir: process.env.BAILEYS_AUTH_DIR ?? './data/baileys-auth',
  };
}
