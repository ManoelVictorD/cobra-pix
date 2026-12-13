# THREAT-MODEL — cobra-pix

Modelo de ameaças deste repositório (baseline de segurança, seção 1 — vale para todos os projetos). Superfícies e controles detalhados seguem a baseline `seguranca-baseline-projetos.md` do programa; este arquivo registra o tripwire de detecção do repositório.

## Canário de detecção (A49)

Este repositório tem um canário de detecção (tripwire) plantado: https://canarytokens.com/feedback/qgwd4b4nyqo5botx6do49fw4d/post.jsp

Se essa URL for acessada, um alerta é disparado para o mantenedor — é o alarme de que alguém está sondando o repositório. Não acesse a URL do canário.
