# Slang Translate — Endcord Mobile

Plugin JavaScript para Endcord Mobile (camada de compatibilidade Revenge/Bunny).

## Recursos

- **Ao enviar:** traduz PT-BR com gírias e abreviações para inglês americano informal.
- **Preview antes do envio:** mostra o texto original e a tradução; você confirma para enviar ou cancela.
- **Ao receber:** acrescenta a tradução PT-BR abaixo da mensagem original.
- **Botão 🌐:** liga/desliga as duas direções na barra de mensagem.
- **Configurações:** tradução enviada/recebida, preview, glossário, provedor, modelo e chave de API.
- **Preservação:** tenta manter menções, emojis personalizados, links, blocos de código e código inline sem tradução.
- **Contexto:** o prompt orienta o modelo a preservar sarcasmo, zoeira, provocação, conversa casual e intensidade. A interpretação depende do texto enviado; o plugin não envia o histórico da conversa como contexto.

## Instalação

1. Coloque `index.js` e `manifest.json` na raiz de um repositório GitHub.
2. No Endcord Mobile, abra **Configurações → Endcord → Plugins → Adicionar plugin** e informe a URL raw da pasta/repositório, terminando com `/`, conforme o formato aceito pela sua versão do Endcord.
3. Ative **Slang Translate**.
4. Abra as configurações do plugin e informe uma chave de API de um provedor compatível com OpenAI Chat Completions.
5. Configure o endereço base e o nome exato do modelo oferecido pelo provedor. Use **Testar tradução**.

## Provedores

O plugin aceita endpoints compatíveis com `POST /chat/completions`. Exemplos de formato (a disponibilidade de modelos e planos gratuitos muda; confirme no provedor):

| Provedor | Endereço base de exemplo |
| --- | --- |
| OpenAI | `https://api.openai.com/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| DeepSeek | `https://api.deepseek.com/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |

**Importante:** o plugin não fornece uma chave nem garante uso gratuito. Mesmo provedores com planos gratuitos podem exigir cadastro, limitar requisições ou alterar modelos disponíveis. Não compartilhe sua chave de API.

## Atualizar depois de editar

Sempre que `index.js` mudar, gere o SHA-256:

```sh
sha256sum index.js
```

Copie o hash completo para o campo `hash` de `manifest.json`. O hash já foi atualizado para esta versão.

Depois use **Refetch** nas configurações do plugin ou reinicie o Endcord.

## Limites conhecidos

- A tradução usa uma API externa: o texto que você enviar para traduzir é transmitido ao provedor escolhido.
- O preview mostra a tradução e pede confirmação; não oferece edição direta dentro da janela.
- O contexto de sarcasmo/zoeira é inferido pelo modelo a partir da mensagem atual e das instruções do prompt, não de mensagens anteriores.
- Mensagens com mais de 2000 caracteres, comandos `/` e blocos de código inteiros são ignorados no envio.
- Traduções recebidas são adicionadas abaixo do original e ficam em cache até o app reiniciar.
- O arquivo é direcionado ao **Endcord Mobile**. Ele não é uma versão para Endcord PC; a versão desktop exigiria integração própria.
- A compatibilidade precisa ser testada na versão do Endcord instalada, porque APIs internas do Discord podem mudar.
