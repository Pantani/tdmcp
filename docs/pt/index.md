---
layout: home
title: tdmcp — servidor MCP para TouchDesigner
titleTemplate: false
description: "O servidor MCP para TouchDesigner. Conecte Claude, Cursor ou Codex e crie sistemas visuais de verdade no TouchDesigner com linguagem natural."

hero:
  name: tdmcp
  text: O servidor MCP para TouchDesigner
  tagline: Pare de cabear nós na mão. Descreva um visual pro Claude, Cursor ou Codex e ele monta uma rede de verdade e tocável dentro do TouchDesigner — sistemas áudio-reativos, generativos, de partículas e 3D com controles ao vivo — conferindo e dando preview do próprio trabalho.
  actions:
    - theme: brand
      text: Sou artista — começar aqui
      link: /pt/guide/what-is-tdmcp
    - theme: alt
      text: Documentação técnica (EN)
      link: /reference/architecture
    - theme: alt
      text: 🇬🇧 Read in English
      link: /

features:
  - title: Descreva, não perca tempo
    details: "\"Crie um túnel de feedback a partir de ruído com blur e displace, adicione bloom e mande para uma janela\" — e os nós aparecem, conectados, no seu projeto."
  - title: Operadores reais, sem chute
    details: Uma referência embutida de 629 operadores, 68 classes Python, padrões de trabalho e técnicas de GLSL faz a IA usar operadores reais do TouchDesigner em vez de inventá-los.
  - title: Vê e corrige o próprio trabalho
    details: Uma ponte dentro do TouchDesigner cria, conecta, inspeciona e dá preview dos nós num ciclo criar → verificar → visualizar, e organiza cada rede num layout legível.
  - title: Feito para performance ao vivo
    details: Sistemas reativos a áudio, generativos e de partículas já chegam tocáveis — com painéis de controle, presets, cues, sync de tempo, entradas MIDI/OSC/DMX e controle pelo celular.
  - title: Funciona até offline
    details: Um copiloto LLM local (tdmcp chat) resolve tarefas simples sem API paga, e o servidor continua usável mesmo com o TouchDesigner fechado.
  - title: 514 ferramentas, três camadas
    details: Dos geradores de uma linha até o CRUD atômico de nós, pacotes de biblioteca, memória de sessão da IA, fluxos de vault e escapes em Python — veja a referência de ferramentas, sempre atualizada (em inglês).
  - title: Imagens, vídeo e música com IA
    details: Transforme um prompt em um fundo ou uma trilha e toque ao vivo. Imagens usam o fal.ai, vídeos usam o fal.ai ou o seu ComfyUI, e música usa um servidor ACE-Step local. Desligado por padrão.
    link: /pt/guide/ai-media
    linkText: Configurar mídia com IA
  - title: Creative RAG (experimental)
    details: "Repertório criativo local e opt-in — obras, artistas e técnicas de licença aberta para você pesquisar como inspiração. Desligado por padrão. Repertório, não policy; sem bridge, DMX ou exec de Python."
    link: /pt/CREATIVE_RAG
    linkText: Leia o guia do Creative RAG
---

## Por onde começar

**🎛️ Eu faço visuais.** Você não precisa programar. Comece por
[O que é o tdmcp?](/pt/guide/what-is-tdmcp), faça a
[instalação em um clique](/pt/guide/install) e então
[crie seu primeiro visual](/pt/guide/first-visual).

**🛠️ Sou desenvolvedor.** A documentação técnica (arquitetura, ferramentas, API
da ponte) está em inglês: [comece pela arquitetura](/reference/architecture).
