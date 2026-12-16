---
description: "Gere imagens e clipes de vídeo com IA a partir de um prompt e toque no TouchDesigner com o tdmcp, usando o fal.ai ou um servidor ComfyUI local."
---

# Imagens e vídeo com IA

O tdmcp transforma um prompt em uma imagem ou em um clipe curto de vídeo e coloca o
resultado no seu projeto do TouchDesigner, como um TOP avulso ou como um fundo com
controles ao vivo.

Isso vem desligado por padrão. Enquanto você não escolher um provedor, essas ferramentas
retornam um erro que diz qual configuração falta e não constroem nada.

::: warning Gere antes, toque ao vivo
Um vídeo leva de segundos a minutos para ser gerado. Prepare os clipes antes do show;
depois que o clipe está no disco, ele toca em tempo real.
:::

## Qual ferramenta pedir

| Ferramenta | O que você recebe |
| --- | --- |
| `create_ai_texture` | Uma imagem em um Movie File In TOP, para você conectar. |
| `create_ai_backdrop` | Um fundo de imagem com controles ao vivo de Brightness, Blur e Scale. |
| `create_ai_video` | Um clipe em um Movie File In TOP, para você conectar. |
| `create_ai_video_backdrop` | Um fundo de vídeo com controles ao vivo de Play, Speed, Brightness, Scale e Blur. |

Para música, veja [Geração de música com ACE-Step](/pt/guide/ace-step).

## Escolha um provedor

| | Imagens | Vídeo | Onde roda | Custo |
| --- | --- | --- | --- | --- |
| **fal.ai** | Sim | Sim | Servidores do fal | Cobrado pelo fal a cada geração |
| **ComfyUI** | Não | Sim | Sua própria GPU | Sem cobrança por geração |

### fal.ai {#fal}

Crie uma chave de API na sua conta do fal.ai e defina estas variáveis no ambiente do seu
cliente MCP. Se você quer só imagens ou só vídeo, defina apenas o provedor correspondente.

```bash
export TDMCP_FAL_KEY="sua-chave"
export TDMCP_IMAGE_GEN_PROVIDER=fal
export TDMCP_VIDEO_GEN_PROVIDER=fal
```

Seu prompt e a imagem inicial, se houver, são enviados ao fal.ai. Veja
[Privacidade](/pt/privacy#atividade-de-rede).

### ComfyUI {#comfyui}

Você precisa de um servidor ComfyUI rodando, do custom node VideoHelperSuite e de um
checkpoint do LTX-Video. O workflow incluído foi pensado para uma GPU NVIDIA com cerca de
24 GB de VRAM.

1. Siga as [notas de instalação do ComfyUI](https://github.com/Pantani/tdmcp/tree/main/assets/comfyui)
   (em inglês) para instalar o node e o checkpoint.
2. Aponte o tdmcp para o servidor e para o arquivo de workflow. Use um caminho absoluto:

   ```bash
   export TDMCP_VIDEO_GEN_PROVIDER=comfyui
   export TDMCP_COMFYUI_VIDEO_WORKFLOW="/caminho/absoluto/para/ltx-video-t2v.api.json"
   ```

O endereço padrão do servidor é `http://127.0.0.1:8188`. Para mudar, defina
`TDMCP_COMFYUI_URL`. Para usar seu próprio workflow, exporte-o com **Save (API Format)**.

### Reinicie o cliente

Reinicie o cliente MCP depois de mudar qualquer uma dessas configurações. A extensão de
um clique do Claude Desktop não tem campos para elas, então coloque-as em
`~/.config/tdmcp/config.json` (ou em `$XDG_CONFIG_HOME/tdmcp/config.json`, se o servidor
rodar com `XDG_CONFIG_HOME` definido):

```json
{
  "videoGenProvider": "comfyui",
  "comfyuiVideoWorkflow": "/caminho/absoluto/para/ltx-video-t2v.api.json"
}
```

Para o fal.ai, use este conteúdo, só com as linhas dos provedores de que você precisa:

```json
{
  "falKey": "sua-chave",
  "imageGenProvider": "fal",
  "videoGenProvider": "fal"
}
```

Esse arquivo passa a guardar sua chave de API, então mantenha-o privado.

A lista completa está em [Variáveis de ambiente](/pt/reference/environment#geracao-de-midia-com-ia).

## Experimente

> *"Gere um fundo panorâmico de neblina atravessando um salão brutalista ao amanhecer, com
> controles de brilho e blur."*

> *"Crie um fundo de vídeo com IA de 5 segundos, com tinta se abrindo em água escura, na
> metade da velocidade."*

> *"Gere uma imagem de uma catedral de vidro e use-a como imagem inicial de um vídeo com
> IA, com a câmera avançando devagar."*

Pelo terminal:

```bash
tdmcp-agent create-ai-video-backdrop --params '{"prompt":"ink blooming in dark water","speed":0.5}'
```

Os outros comandos são `create-ai-texture`, `create-ai-backdrop` e `create-ai-video`.

## Opções de vídeo

| Opção | Valores | Padrão |
| --- | --- | --- |
| `model` | `ltx-video`, ou `ltx-2` para clipes mais longos e resolução maior, a um preço maior | `ltx-video` |
| `duration_seconds` | 1 a 20. O `ltx-video` é fixo em 5 | 5 |
| `resolution` | `512x512`, `768x512`, `1280x720`, `1920x1080`, ou `4k` com `ltx-2` | `768x512` |
| `init_image` | Caminho absoluto de um PNG, JPEG ou WebP de até 32 MiB | Nenhum |
| `seed` | Qualquer número inteiro | Escolhido pelo provedor |

No ComfyUI, o checkpoint do seu workflow decide qual modelo roda. O `init_image` também
exige um workflow com um node `LoadImage`; o incluído só gera vídeo a partir de texto.

## Bom saber

- **Pedir duas vezes devolve o mesmo arquivo.** Um pedido idêntico reaproveita o resultado
  em cache, sem gerar de novo. Mude o `seed` para ter uma variação.
- **Guarde os arquivos que seu projeto usa.** Imagens e clipes ficam em
  `.tdmcp/image-gen` e `.tdmcp/video-gen`, e os TOPs leem de lá. Se você apagar uma dessas
  pastas, os projetos que usam esses arquivos ficam sem eles.
- **O arquivo pronto não se perde se o TouchDesigner estiver fechado.** O erro mostra o
  caminho no disco, para você carregar depois.

::: info Ainda não testado ao vivo
Essas ferramentas passam nos testes offline, mas ainda não foram executadas com o serviço
real do fal.ai, um servidor ComfyUI de verdade ou o TouchDesigner aberto. Teste antes de
depender delas em um show.
:::
