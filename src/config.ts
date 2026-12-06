/**
 * Configuração por variáveis de ambiente. Falha fechada quando falta
 * configuração obrigatória em produção (NODE_ENV=production).
 * Em desenvolvimento, a senha de admin ausente gera uma senha efêmera
 * gravada em ./data/admin-ephemeral-password.txt (modo 0600) — nunca há
 * senha padrão fixa e a senha nunca vai para o log.
 */

export type WhatsappProviderKind = 'baileys' | 'cloud' | 'log';

export interface AppConfig {
  port: number;
  nodeEnv: string;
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
  const value = process.env[name];
  if (!value) throw new Error(`Configuração obrigatória ausente: ${name}`);
  return value;
}

export function loadConfig(): AppConfig {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const adminPasswordHash = process.env.ADMIN_PASSWORD_HASH ?? '';
  if (nodeEnv === 'production' && !adminPasswordHash) {
    throw new Error(
      'ADMIN_PASSWORD_HASH é obrigatório em produção. Gere com: npm run hash-password',
    );
  }
  if (nodeEnv === 'production') {
    required('PIX_KEY');
    required('PIX_RECEIVER_NAME');
    required('PIX_CITY');
    required('DATABASE_URL');
  }
  const provider = (process.env.WHATSAPP_PROVIDER ?? 'baileys') as WhatsappProviderKind;
  if (!['baileys', 'cloud', 'log'].includes(provider)) {
    throw new Error(`WHATSAPP_PROVIDER inválido: ${provider} (use baileys|cloud|log)`);
  }
  return {
    port: Number(process.env.PORT ?? 3000),
    nodeEnv,
    publicPortalUrl: (process.env.PUBLIC_PORTAL_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    databaseUrl:
      process.env.DATABASE_URL ?? 'postgres://cobra:cobra@localhost:5432/cobra',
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
