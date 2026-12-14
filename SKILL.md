---
name: nano-banana-3
description: >-
  Gera e edita imagens usando o modelo Nano Banana 3 (gemini-nano-banana-3) no
  Playground do Google AI Studio sem API Key e sempre com pensamento no máximo
  (High). Usa o script rápido via Brave CDP (`scripts/nb3.mjs`) em segundo
  plano com extração nativa em 1K/2K/4K/8K e modo lote, com fallback pelo
  subagente `browser`.
---

# Nano Banana 3 (Google AI Studio Playground)

Fluxo rápido para gerar ou editar imagens no **Nano Banana 3** (`gemini-nano-banana-3`) sempre com **`Thinking level = High`** e sem API Key.

## Regras Obrigatórias
1. **Pensamento sempre no máximo:** `Thinking level` DEVE ficar em **`High`** (padrão do site é `Medium`).
2. **Sem roubar foco nem mexer em abas do usuário:** use abas novas em segundo plano (`background: true`) e feche ao terminar.
3. **Preferência pelo script CDP:** sempre tente primeiro `./scripts/nb3.mjs` (0 tokens de navegação, extração nativa em 2K/4K/8K, ~30s). Use o subagente `browser` apenas como fallback se o Brave CDP (`127.0.0.1:9222`) não responder.

---

## Modo Rápido (Padrão — Script `nb3.mjs` via Brave CDP)

O script [nb3.mjs](./scripts/nb3.mjs) automatiza tudo em background via Node + CDP (`127.0.0.1:9222`): configura `Thinking Level = High`, `Images only`, `Aspect ratio`, `Resolution`, `Background`, desliga `Grounding` por padrão, envia referências (`DOM.setFileInputFiles`), aguarda o turno do modelo e salva o `blob:` original em resolução cheia.

### Uso único
```bash
node ~/.gemini/config/skills/nano-banana-3/scripts/nb3.mjs \
  --prompt "..." \
  --ref ./referencia.jpg \
  --aspect 16:9 --res 2K --bg auto \
  --out ./saida.jpg
```

### Uso em lote (paralelo ou sequencial)
```bash
node ~/.gemini/config/skills/nano-banana-3/scripts/nb3.mjs \
  --batch ./jobs.json \
  --concurrency 2
```
Cada item de `jobs.json` aceita `{ "prompt", "ref", "out", "aspect", "res", "bg", "format", "resize", "quality" }`.

### Flags principais
* `--prompt "..."` ou `--prompt-file <caminho>`
* `--ref <caminho>` (pode repetir várias vezes para múltiplas referências)
* `--out <caminho>` (`.jpg`, `.png` ou `.webp`; se `.webp` ou `--resize`, converte com `/usr/bin/magick`)
* `--aspect`: `Auto` (padrão), `1:1`, `16:9`, `9:16`, `4:3`, `3:4`, `3:2`, `2:3`, `5:4`, `4:5`, `21:9`, `4:1`, `1:4`, `8:1`, `1:8`
* `--res`: `Auto`, `1K`, `2K` (padrão), `4K`, `8K`
* `--bg`: `Auto` (padrão), `Opaque`, `Transparent`
* `--format`: `images` (padrão: `Images only`) | `both` (`Images & text`)
* `--grounding`: mantém `Grounding with Google Search` e `Image search` ligados (desligados por padrão)
* `--user`: `auto` (padrão: tenta `/u/0/` depois `/u/1/`), `0`, `1`

> **Dica técnica (DOM do AI Studio):** os `<mat-select>` funcionam de forma instantânea via teclas `ArrowUp`/`ArrowDown` após `.focus()`, e turnos virtualizados só hidratam o `<img>` em aba em background com `Emulation.setFocusEmulationEnabled({ enabled: true })` (tudo já tratado dentro do `nb3.mjs`).

---

## Fallback (Subagente `browser`)
Se `http://127.0.0.1:9222/json/version` falhar, delegue ao subagente `browser` (`Model: "flash"`):
1. Abrir **nova aba** em `https://aistudio.google.com/u/1/prompts/new_chat?model=gemini-nano-banana-3` (ou `/u/0/`).
2. Configurar `Thinking level` → **`High`** (combobox precisa de `{ force: true }`), `Images only`, `Aspect ratio`, `Resolution` e `Grounding` conforme o pedido.
3. Referências (se houver): copiar para `<Artifact Directory Path>/browser_sandbox/uploads/<arquivo>` e anexar via `Insert images, videos, or files` → `Upload files`.
4. Preencher `textarea[aria-label="Enter a prompt"]` e clicar `Run`.
5. Capturar via `View full image` + `page.screenshot()` no viewport `1280x720` (com mouse em `(0, 0)`) e recortar usando `img.boundingBox() * (1024/1280)`.
