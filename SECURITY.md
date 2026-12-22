# Política de Segurança

## Reportar uma vulnerabilidade

Encontrou um problema de segurança no cobra-pix? **Não abra uma issue pública.**

Envie um e-mail para **victorduarterabelo@gmail.com** com o assunto
`[cobra-pix] Vulnerabilidade de segurança`, descrevendo:

- o que você encontrou e onde (arquivo/rota/versão);
- como reproduzir (passos mínimos);
- o impacto que você avalia.

Você receberá uma confirmação em até 5 dias úteis. Depois da correção,
a vulnerabilidade é divulgada com crédito a quem reportou (se desejar).

## O que o projeto protege

O cobra-pix lida com **dinheiro e dados pessoais** (nome + WhatsApp de
clientes do MEI). As proteções da v1 estão documentadas em
`docs/THREAT-MODEL.md`:

- senha de admin com hash Argon2, sessão por cookie HttpOnly + CSRF;
- portal público só por token aleatório de 128 bits (token errado = 404);
- QR Pix estático gerado localmente, sem PSP e sem dado sensível em log;
- dependências atualizadas via Dependabot; CI com Trivy e Gitleaks.

## Rotação de segredos

Se um segredo vazar, rotacione-o imediatamente (procedimento por segredo em
`docs/THREAT-MODEL.md`, seção "Rotação de segredos") e revogue o antigo no
provedor. Nenhum segredo está hardcoded — todos vivem em variáveis de ambiente.

## O que o projeto NÃO faz

- Não guarda credenciais de WhatsApp no repositório (a sessão vive em
  volume Docker, fora do Git).
- Não concilia pagamentos automaticamente na v1 (a confirmação é manual
  — ver o README).

## Versões suportadas

| Versão | Suporte de segurança |
|---|---|
| 1.0.x (atual: 1.0.0, tag v1.0.0) | Sim, correções de segurança |
| anteriores a 1.0 | Não |

## Release imutável

- Tag publicada nunca é movida, reescrita ou reutilizada. Correção sai
  sempre em versão nova, com incremento de patch no SemVer.
- Artefato de release nunca é substituído: o workflow de release falha
  se a release da tag já existir, sem sobrescrever arquivo publicado.
- Cada release publica SBOM SPDX, arquivo `SHA256SUMS` com o checksum
  SHA-256 dos artefatos e atestação de proveniência do build. Confira o
  checksum antes de usar qualquer artefato baixado.
