# Modelo de Ameaças — cobra-pix

O cobra-pix lida com **dinheiro e dados pessoais** (nome + WhatsApp de
clientes do MEI). Este documento registra ativos, atacantes e controles.

## Ativos

| Ativo | Sensibilidade |
|---|---|
| Senha de admin (hash Argon2) | Alta — acesso total ao painel |
| Sessões de admin (cookie) | Alta — sequestro = acesso total |
| Dados de clientes (nome + WhatsApp) | Média — dado pessoal (LGPD) |
| Portal tokens (128 bits) | Média — acesso à cobrança sem login |
| Sessão do WhatsApp (Baileys, em disco) | Alta — permite enviar como o número |
| BR Codes / valores de cobrança | Média — exposição indevida |

## Atacantes e vetores

| Atacante | Vetor | Controle |
|---|---|---|
| Visitante curioso | Adivinhar `portal_token` | Token aleatório de 128 bits; token errado → 404, sem vazar existência; sem endpoint de listagem pública |
| Atacante de força bruta | Login do admin | Argon2 + rate limit (5 tentativas → bloqueio 5 min) + senha forte exigida na prática |
| Atacante de rede | Roubo de sessão | Cookie HttpOnly, SameSite=Lax, Secure em produção; CSRF em todo POST/PUT/DELETE autenticado; expiração de 12 h |
| Atacante de injeção | SQL injection | `pg` com prepared statements em tudo; validação Zod em toda entrada |
| Vazamento de log | Dado pessoal em log | Logs só com metadados (para quem, quando, status) — nunca conteúdo de mensagem, valor ou dado pessoal |
| Roubo do número de WhatsApp | Banimento / uso indevido da sessão Baileys | Número DEDICADO (nunca o pessoal); sessão em volume Docker, fora do repo; volume baixo e humano (só a régua) |
| Funcionário / ex-dono | Acesso residual | Sessões vivem em memória (morrem no restart); trocar `ADMIN_PASSWORD_HASH` invalida logins futuros |

## O que NÃO é ameaça na v1 (por desenho)

- **Cliente mentir "Já paguei":** o dono só confirma depois de ver o dinheiro
  na conta. O risco é aceito e documentado (é o preço de não ter PSP na v1).
- **BR Code falsificado:** o QR é estático e aponta para a chave Pix do MEI;
  não há como "falsificar" um pagamento — só o extrato do dono prova o recebimento.

## Controles fora do código

- Dependabot (npm + GitHub Actions) + Trivy na imagem Docker + Gitleaks
  com varredura de histórico completo no CI.
- Imagem Docker multi-stage, usuário não-root.
- `.env` nunca commitado; `.env.example` com chaves vazias.

## Riscos aceitos (registrados)

1. **Banimento do número no WhatsApp não oficial** — fora do controle do
   código. Mitigações: número dedicado, volume baixo, abstração do provedor
   e caminho de evolução para a Cloud API (ver `docs/whatsapp-evolucao.md`).
2. **Sessão em memória** — um restart do container desloga o admin (aceitável
   na v1; sessões persistidas são evolução futura).
3. **Confirmação manual** — não escala para centenas de cobranças por dia;
   a v2 resolve com PSP (ver Roadmap em `docs/architecture.md`).
