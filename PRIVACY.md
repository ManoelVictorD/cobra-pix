# Privacidade — cobra-pix

- **Telemetria de terceiros: nenhuma.** Sem analytics, pixel ou fonte
  externa rastreável na demonstração.
- **Dado local fica local.** O que a interface guarda no navegador
  (localStorage/IndexedDB, quando usa) serve só ao funcionamento no
  próprio dispositivo, com expiração e caminho de apagar/exportar na
  própria interface quando há dado do usuário.
- **Minimização:** só o campo necessário à tarefa; nada de CPF, senha
  ou dado sensível em log, URL ou armazenamento em claro.
- **Base legal e finalidade:** execução da tarefa pedida pelo usuário;
  nenhum compartilhamento com terceiros além do serviço que o próprio
  usuário configurar explicitamente.
- **Direitos:** apagar os dados locais do navegador encerra o
  tratamento local; dúvidas pelo canal do SECURITY.md.

## Registro das operações de tratamento (art. 37 da LGPD, 2026-12-26)

Controlador: o MEI que instala o cobra-pix na própria infraestrutura.
Operação principal: cadastrar cliente (nome, WhatsApp e e-mail
opcional) e cobrança (descrição, valor, vencimento) para gerar o QR
Pix e lembrar o pagamento. Base legal: execução de contrato com o
cliente do MEI e legítimo interesse na cobrança do valor devido.
Compartilhamento: a mensagem de lembrete sai pelo provedor de
WhatsApp que o próprio MEI configurar; o portal guarda só o hash
SHA-256 do token do link, nunca o token em claro. Retenção: cliente
e cobrança ficam até o MEI excluir o cliente, o que apaga as
cobranças dele; eventos de auditoria são append-only na instalação
dele. Medidas: senha do administrador com argon2, cookie de sessão
com CSRF, expiração e revogação do link do portal. Nenhum dado vai
para o autor do projeto: não há telemetria nem servidor central.
