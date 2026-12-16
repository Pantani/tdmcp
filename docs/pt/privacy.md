---
title: Política de privacidade
description: "O tdmcp roda na sua própria máquina, não coleta dados pessoais e não tem telemetria. Só contata um serviço externo quando você usa um recurso que precisa dele."
aside: false
---

# Política de privacidade

_Última atualização: 15 de dezembro de 2026_

## Resumo

**O tdmcp não coleta nenhum dado pessoal.** Ele roda na sua própria máquina, não exige uma
conta do tdmcp e não tem telemetria nem análise. Não envia nada para o autor. Alguns
recursos opcionais contatam um serviço externo quando você os usa, e a geração de imagens
e vídeo com IA pelo fal.ai envia o seu prompt a esse serviço. Eles estão listados em
[Atividade de rede](#atividade-de-rede). A única coisa que o tdmcp guarda sem você pedir é
um registro local de builds no seu próprio disco, descrito abaixo, que você pode desligar.

## O que é o tdmcp

O tdmcp é um servidor local de [Model Context Protocol](/pt/reference/architecture)
mais uma pequena **ponte** em Python que roda dentro do seu próprio processo do
[TouchDesigner](https://derivative.ca). O tdmcp não tem nenhum serviço hospedado
próprio: você instala tudo ao lado do TouchDesigner no seu próprio computador, e o
seu cliente de IA (Claude Desktop, Claude Code, Codex ou Cursor) inicia o servidor
local.

## Dados que coletamos

**Nenhum.** O tdmcp não tem:

- contas de usuário, login ou autenticação própria;
- telemetria, análise ou rastreamento de uso;
- relatórios de erro ou de falha enviados para qualquer lugar.

## Atividade de rede

O tdmcp **não faz nenhuma chamada de rede automática ou em segundo plano** por
conta própria, e nunca envia nada para o autor, para a Anthropic ou para qualquer
serviço de análise ou telemetria. Sua atividade normal são requisições HTTP locais
para a sua **própria** ponte do TouchDesigner em `127.0.0.1:9980` (o host e a porta
são configuráveis pelo usuário via `TDMCP_TD_HOST` / `TDMCP_TD_PORT`).

O tdmcp só se conecta a qualquer outra coisa quando **você usa um recurso que precisa
disso**:

- **Imagens e vídeo com IA.** Desligado por padrão. Com o provedor `fal`, o tdmcp envia ao
  [fal.ai](https://fal.ai) o seu prompt, as configurações da geração, a sua chave de API e,
  se houver, a imagem inicial. Com o provedor `comfyui`, o seu prompt, as
  configurações da geração e a imagem inicial, se houver, vão para o servidor ComfyUI que
  você configurar, que por padrão fica na sua própria máquina.
- **Música com IA.** Desligado por padrão. Prompts e letras vão para o servidor ACE-Step
  que você configurar, que por padrão fica na sua própria máquina.
- **Copiloto de IA embutido.** Ele envia suas mensagens ao endpoint de modelo de linguagem
  definido em `TDMCP_LLM_BASE_URL`, que por padrão é um runtime **local** em
  `127.0.0.1:11434` (por exemplo, Ollama). Se você definir um endpoint remoto, suas
  mensagens vão para lá.
- **Telegram.** Se você configurar o copiloto do Telegram, as mensagens passam pela Bot API
  do Telegram.
- **Importação de shaders.** `import_shadertoy` e `import_isf_shader` buscam o shader em
  `shadertoy.com` ou na URL exata que você passar. `TDMCP_OFFLINE=1` desativa a
  `import_shadertoy`.
- **Pacotes e bibliotecas de referência.** Instalar um pacote, ou sincronizar o Creative RAG
  ou o Project RAG, baixa conteúdo do GitHub, de acervos de museus e das outras fontes que
  você escolher.
- **Redes que se conectam a um serviço.** Algumas ferramentas montam redes do TouchDesigner
  que contatam um serviço escolhido por você, como um modelo de IA na nuvem, o Google Sheets
  ou mapas. Essas redes enviam o que você direcionar para elas.

Os arquivos que você pede para o tdmcp gravar, como receitas, presets, snapshots, mídia
gerada e exportações para o [vault](/reference/tools), são salvos no seu próprio disco. O
tdmcp só envia um arquivo quando você o passa a um recurso que precisa dele, como a imagem
inicial de um vídeo.

O tdmcp também mantém um **registro local de builds** em `~/.tdmcp/builds`: um
histórico privado de cada rede que ele termina (nome e argumentos da ferramenta, tipos
e parâmetros dos nós, conexões, avisos, erros e uma imagem de preview), para que seu
trabalho anterior possa ser encontrado de novo. Ele fica na sua máquina e nunca é
enviado para lugar nenhum. Valores que parecem segredos são mascarados antes da
gravação, e só os 1.000 builds mais recentes são mantidos. Defina
`TDMCP_BUILD_LOG=off` para desligar, e apague essa pasta para remover o que foi
registrado.

## Seu cliente de IA

Quando você descreve um visual, o seu comando e as respostas da IA são processados
pelo **cliente de IA que você escolheu** (por exemplo, o Claude Desktop) sob a
**política de privacidade desse cliente**. O tdmcp não é o controlador desses dados
e não adiciona nenhuma coleta própria por cima do seu cliente.

## Terceiros

O tdmcp não inclui **nenhum SDK de terceiros, rastreador ou análise**. O npm e o
GitHub são canais de distribuição do software e operam sob as próprias políticas de
privacidade. O tdmcp só contata outros serviços de terceiros quando você usa um recurso
que precisa deles, e envia apenas o que esse recurso exige. O que cada serviço faz com
isso segue a política de privacidade do próprio serviço. Veja
[Atividade de rede](#atividade-de-rede).

## Segurança

A ponte do TouchDesigner executa Python dentro do seu próprio processo do
TouchDesigner e escuta na porta `9980` em todas as interfaces de rede, então rode-a só em
uma rede confiável. Você continua no controle do acesso:

- mantenha os endpoints de execução de código arbitrário fechados por padrão,
  exceto quando você definir explicitamente `TDMCP_BRIDGE_ALLOW_EXEC=1` dentro do
  TouchDesigner, e
- exija um token de portador definindo `TDMCP_BRIDGE_TOKEN` no servidor e no
  TouchDesigner quando a ponte puder ser acessada além de uma máquina local
  confiável.

Veja a [referência de arquitetura](/pt/reference/architecture) e as
[variáveis de ambiente](/pt/reference/environment) para o modelo de segurança
completo.

## Retenção e exclusão de dados

Como o autor não recebe nenhum dado do tdmcp, não há nada para armazenarmos, retermos ou
excluirmos. Para o que você enviou a um serviço externo, como o fal.ai, use as opções de
exclusão do próprio serviço. Remover a extensão remove o software;
quaisquer arquivos locais que você criou permanecem sob o seu controle, no seu
próprio disco.

## Contato

Dúvidas sobre esta política? Abra uma issue em
[github.com/Pantani/tdmcp/issues](https://github.com/Pantani/tdmcp/issues).

## Alterações

Se esta política mudar, a versão atualizada será publicada nesta página com uma
nova data de "última atualização" acima.
