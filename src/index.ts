/**
 * Boot do cobra-pix: carrega config, roda migrações, sobe o servidor e
 * agenda a régua (diário 08:00 BRT + reprocessamento de atrasados na subida).
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import cron from 'node-cron';
import { Pool } from 'pg';
import { loadConfig } from './config.js';
import { buildApp } from './server.js';
import { PostgresStore, runMigrations } from './db.js';
import { createProvider } from './services/whatsapp/provider.js';
import { runReminderSweep } from './jobs/reminderJob.js';
import { hashPassword } from './auth.js';

async function main(): Promise<void> {
  const config = loadConfig();

  // Senha de admin efêmera em desenvolvimento (sem hash no .env): gera uma
  // com CSPRNG, grava num arquivo 0600 e segue — a senha NUNCA vai para o
  // log (A11). Em produção o boot falha sem o hash.
  let adminHash = config.adminPasswordHash;
  if (!adminHash) {
    const ephemeral = randomBytes(12).toString('base64url');
    adminHash = await hashPassword(ephemeral);
    mkdirSync('./data', { recursive: true });
    const ephemeralPath = join('./data', 'admin-ephemeral-password.txt');
    // `wx` + remoção prévia do link/arquivo: nunca segue symlink
    // pré-plantado nem mantém permissão antiga (mode só vale na criação).
    try {
      unlinkSync(ephemeralPath);
    } catch {
      // Não existia — segue para a criação exclusiva.
    }
    writeFileSync(ephemeralPath, `${ephemeral}\n`, { mode: 0o600, flag: 'wx' });
    console.log(
      `\n[cobra-pix] ADMIN_PASSWORD_HASH ausente (dev): senha efêmera do admin (${config.adminEmail}) gerada em ${ephemeralPath} (modo 0600).\n` +
        'Leia o arquivo para entrar; defina ADMIN_PASSWORD_HASH com `npm run hash-password` para uma senha fixa.\n',
    );
  }
  const effectiveConfig = { ...config, adminPasswordHash: adminHash };

  const pool = new Pool({ connectionString: effectiveConfig.databaseUrl });
  await runMigrations(pool);
  const store = new PostgresStore(pool);
  const whatsapp = createProvider(effectiveConfig.whatsappProvider, {
    cloudToken: effectiveConfig.whatsappCloudToken,
    phoneNumberId: effectiveConfig.whatsappPhoneNumberId,
    baileysAuthDir: effectiveConfig.baileysAuthDir,
  });

  const app = await buildApp({ config: effectiveConfig, store, whatsapp });

  // Régua: todo dia 08:00 BRT + reprocessamento na subida (catch-up).
  let sweeping = false;
  const sweep = async (label: string) => {
    if (sweeping) return;
    sweeping = true;
    try {
      const result = await runReminderSweep(store, whatsapp, new Date(), effectiveConfig.publicPortalUrl);
      console.log(`[régua:${label}] devidos=${result.due} enviados=${result.sent} falhas=${result.failed} pulados=${result.skipped}`);
    } catch (err) {
      console.error('[régua] erro no sweep:', err instanceof Error ? err.message : err);
    } finally {
      sweeping = false;
    }
  };
  cron.schedule('0 8 * * *', () => void sweep('08:00'), { timezone: 'America/Sao_Paulo' });
  await sweep('boot');

  await app.listen({ port: effectiveConfig.port, host: '0.0.0.0' });
  console.log(`[cobra-pix] ouvindo em http://localhost:${effectiveConfig.port} (WhatsApp: ${whatsapp.kind})`);
}

main().catch((err) => {
  console.error('[cobra-pix] falha ao subir:', err instanceof Error ? err.message : err);
  process.exit(1);
});
