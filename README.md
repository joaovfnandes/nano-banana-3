# nano-banana-3

Skill do Antigravity para gerar e editar imagens com o modelo **Nano Banana 3** (`gemini-nano-banana-3`) direto pelo Google AI Studio Playground **sem API Key** e sempre com **Thinking level = `High`**.

Inclui o script [nb3.mjs](./scripts/nb3.mjs), que automatiza tudo em aba em segundo plano via Brave CDP (`127.0.0.1:9222`) com extração nativa em **1K / 2K / 4K / 8K** e modo em lote (`--batch`).

## Instalação

```bash
gh repo clone joaovfnandes/nano-banana-3 ~/.gemini/config/skills/nano-banana-3
```

## Pré-requisitos

* **Brave** em execução com `--remote-debugging-port=9222` e logado em `aistudio.google.com`
* **Node 22+** (`fetch` e `WebSocket` nativos, sem dependências npm)
* *(Opcional)* **ImageMagick** (`/usr/bin/magick`) para converter automaticamente para `.webp` ou aplicar `--resize`

## Uso rápido

### Imagem única (com referência opcional)

```bash
node ~/.gemini/config/skills/nano-banana-3/scripts/nb3.mjs \
  --prompt "Mantenha enquadramento e rosto. Adicione luz lateral azul fria." \
  --ref ./referencia.jpg \
  --aspect 16:9 --res 2K --bg auto \
  --out ./saida.jpg
```

### Em lote (`--batch`)

```bash
node ~/.gemini/config/skills/nano-banana-3/scripts/nb3.mjs \
  --batch ./jobs.json \
  --concurrency 2
```

Cada item de `jobs.json` aceita `{ "prompt", "ref", "out", "aspect", "res", "bg", "format", "resize", "quality" }`.

Veja [SKILL.md](./SKILL.md) para todas as flags e o fluxo completo.
