# Vértice: guia para quem continuar o projeto (IA ou pessoa)

App de estudos para concursos (o dono estuda para concurso de bombeiro), para **Windows**,
feito em **Electron + React + TypeScript + Vite**. Interface em português do Brasil.

## Como o projeto é organizado

- `electron/main.cjs`: processo principal do Electron (janela, arquivos, PDFs, notícias do PCI,
  downloads, navegador interno com `<webview>`, atualização automática). CommonJS.
- `electron/preload.cjs`: expõe `window.vertice` para a interface (ponte segura via IPC).
- `src/lib/bridge.ts`: **toda chamada ao sistema passa por aqui**. Se `window.vertice` existe,
  usa o Electron; senão, usa um modo "prévia no navegador" (localStorage, sem abrir programas).
  Ao adicionar um recurso que precisa do sistema: implemente no `main.cjs`, exponha no
  `preload.cjs`, declare no tipo `Bridge` e dê uma versão de prévia no objeto `web`.
- `src/lib/store.ts`: estado global (zustand) e dados persistidos (edital, tarefas, atalhos,
  sessões de foco, PDFs, questões). Os dados ficam em `%APPDATA%\Vértice\vertice-data.json`.
- `src/views/`: telas (Início/Dashboard, Edital, Pdfs, Tasks, Focus, Browser, News, Settings,
  Shortcuts, Welcome). `src/components/ui.tsx`: componentes base (Mark = marca-texto, Modal...).
- `src/styles.css`: todo o visual. Tokens no topo (`:root`).
- `build/installer.nsi`: instalador NSIS próprio (por usuário, sem admin). `build/icon.*`: ícone.

## Regras de design (seguir sempre)

- Fundo **preto puro** (#000), fonte **Geist** (Inter como reserva), hierarquia por tamanho e peso.
- Cores com significado (não decorar): **laranja** `--fire` = ação principal e item ativo;
  **âmbar** `--amber` = destaque e "hoje"; **vermelho** `--red` = urgência/atrasado/erro;
  **verde** `--go` = concluído/acerto ≥ 80%; **azul água** `--water` = pausas do pomodoro e sons.
- Matérias usam cores de marca-texto (`INKS` em `src/lib/util.ts`); o nome da matéria fica
  "marcado" na proporção do progresso.
- Nada de rótulos em CAIXA ALTA, emojis como ícone ou gradientes decorativos. Ícones: lucide-react.
- Textos curtos, em português, voz ativa. Botão diz o que faz ("Salvar anotação", não "OK").
- Nunca use `alert/confirm/prompt`: use `ask()` de `src/lib/confirm.ts`.

## Rodar e testar

```bash
npm install
npm run dev                         # prévia da interface no navegador (sem recursos do Windows)
VITE_PREVIEW=1 npm run dev          # prévia com dados de exemplo
npm run build && npm start          # app completo no Electron
npx tsc --noEmit                    # checagem de tipos (deve passar sem erros)
```

## Como publicar uma versão nova (atualização automática)

**REGRA OBRIGATÓRIA:** sempre que qualquer atualização, melhoria ou correção for feita no app,
**incremente automaticamente** o campo `version` em `package.json` (ex.: `1.1.52` → `1.1.53`)
e adicione um resumo curto no topo de `release-notes.md` (português, para o usuário final) —
mesmo que o usuário não peça explicitamente para atualizar a versão. O workflow só dispara uma
nova build/release quando `package.json` muda na branch `main`.

1. Aumente `version` no `package.json` (ex.: `1.1.52` → `1.1.53`).
2. Escreva o que mudou no topo de `release-notes.md` (português, para o usuário final).
3. Envie para a branch `main`.

O GitHub Actions (`.github/workflows/release.yml`) gera o instalador num Windows e publica em
Releases como `Vertice-Setup-X.Y.Z.exe`. O app instalado verifica `PedroBomba01/vertice`
(campo `vertice.updateRepo` do package.json) ao abrir e a cada 6 h, baixa e oferece
"Reiniciar e atualizar". **Não mude o nome do arquivo do instalador nem o `updateRepo`.**

## Cuidados

- O instalador não tem assinatura digital: o "Controle Inteligente de Aplicativos" do Windows 11
  bloqueia o app se estiver ligado.
- Notícias: `news:pci` em `main.cjs` lê a página https://www.pciconcursos.com.br/noticias/ e extrai
  links `/noticias/<slug>`. Se o PCI mudar o site, é aí que se ajusta.
- Rádios: SomaFM e Radio Swiss (`src/lib/audio.ts`). Sons de ambiente são gerados por Web Audio.
- Removido a pedido do dono: integração de revisões do Anki (AnkiConnect). O atalho que abre o
  Anki continua.
