# Vértice: guia para quem continuar o projeto (IA ou pessoa)

App de estudos para concursos (o dono estuda para concurso de bombeiro), para **Windows**,
feito em **Electron + React + TypeScript + Vite**. Interface em português do Brasil.

## Como o projeto é organizado

- `electron/main.cjs`: processo principal do Electron (janela principal, cronômetro flutuante,
  protocolo `vertice-fc-img://`, arquivos e PDFs, anotações, resumos, notícias do PCI,
  navegador interno com `<webview>`, injeção no Modo IA, monitoramento de energia/ociosidade e
  atualização automática). CommonJS, usa apenas módulos nativos do Node + Electron.
- `electron/dataStorage.cjs`: persistência segura (`vertice-data.json` com escrita atômica,
  cópias diárias em `backups/` guardando as 14 mais recentes, recuperação segura sem sobrescrever
  o original, histórico de revisões de flashcards em `flashcard-logs.jsonl` sem limite de linhas
  e imagens dos flashcards dedupadas por SHA-256 em `flashcards-imagens/`).
- `electron/updater.cjs`: consulta de novas versões via `github.com/releases/latest` (imune ao
  403 da API pública), leitura do `.sha256` e validação SHA-256 antes de executar o instalador.
- `electron/pci.cjs`: leitura e normalização de notícias do PCI Concursos.
- `electron/preload.cjs`: expõe `window.vertice` para a interface (ponte segura via IPC).
- `src/lib/bridge.ts`: **toda chamada ao sistema passa por aqui**. Se `window.vertice` existe,
  usa o Electron; senão, usa o modo web/celular com persistência em **IndexedDB** (`src/lib/webDb.ts`)
  para dados, histórico de revisões, imagens de flashcards (`src/lib/fcImageCache.ts`), imagens de
  resumos e anotações de PDFs, migrando do `localStorage` somente após conferir a cópia.
  Ao adicionar um recurso nativo: implemente em `electron/main.cjs`, exponha em
  `electron/preload.cjs`, declare no tipo `Bridge` e forneça fallback no objeto `web`.
- `src/lib/store.ts` e `src/lib/syncMeta.ts`: estado global (Zustand), metadados de preparação
  para sincronização futura (`id`, `updatedAt`, `deletedAt` e `syncTombstones`, com cópia de
  segurança antes da migração) e ações persistidas: edital/matérias, PDFs (com localização de
  arquivo movido preservando anotações), resumos, redações, questões, flashcards FSRS-5 (com
  `guid`, importação `.apkg`/`.colpkg`/`.txt`/`.json` e lixeira), tarefas, sessões de estudo,
  playlists de música do YouTube e lixeira (PDFs, resumos, redações, flashcards e questões).
  No Windows, os dados ficam em `%APPDATA%\Vértice\`.
- `src/lib/timer.ts`: cronômetro contínuo com reconhecimento automático de matéria, pausa exata
  em suspensão/bloqueio de tela (`powerMonitor`), proteção contra saltos > 60 s e aviso após
  15 min de inatividade (no modo web, `visibilitychange` pergunta se mantém ou desconta o tempo
  em segundo plano).
- `src/lib/fsrs.ts`, `src/lib/apkg.ts`, `src/lib/ankiTransfer.ts`: algoritmo FSRS-5, passos de
  aprendizagem com unidades (`m`, `h`, `d`), Cloze, oclusão de imagem, LaTeX (KaTeX) e
  importação/exportação compatível com o Anki.
- `src/lib/backup.ts`: backup completo `.zip` (dados, `flashcard-logs.jsonl`, imagens dos
  flashcards, imagens dos resumos, anotações dos PDFs e preferências locais — compatível nos
  dois sentidos entre Windows e celular/web) e backup automático semanal configurável em Ajustes
  (mantendo os 8 mais recentes).
- `src/lib/pwa.ts`, `public/manifest.webmanifest`, `public/sw.js` e `.github/workflows/pages.yml`:
  PWA instalável com funcionamento offline, ícones gerados a partir de `build/icon.svg`, aviso
  **Atualizar** (nunca recarregando durante uma revisão e nunca registrando service worker no
  Electron) e publicação separada no GitHub Pages em `/vertice/`.
- `src/views/`: telas (`Dashboard`, `Edital`, `Library`, `Pdfs` + `TrashView`, `Summaries`, `Questions`,
  `Essays`, `Flashcards`, `Tasks` em painel fixo à direita, `Focus`, `Browser`, `News`, `Settings`,
  `Shortcuts`, `Welcome` e `More` para o menu mobile).
- `src/components/`: componentes reutilizáveis (`ui.tsx`, `FlashcardModal.tsx`,
  `BrowserAiWidget.tsx`, `GlobalSearch.tsx`, `PlaylistHost.tsx`, `PwaBanners.tsx`, etc.).
- `src/styles/`: folhas modulares importadas por `src/styles.css` (tema escuro `#000` com `--text-3: #8a8a8a`,
  tema claro quente `#f7f5f1` e `mobile.css` escopado sob `html.mobile-web` para `< 760 px` no modo web).
- `build/installer.nsi`: instalador NSIS próprio (por usuário, sem admin). `build/icon.*`: ícone.

## Regras de design (seguir sempre)

- Fundo **preto puro** (`#000`) no modo escuro (com `--text-3: #8a8a8a`) e fundo levemente quente
  (`#f7f5f1`) no modo claro em Ajustes; fonte **Geist** (Inter como reserva), hierarquia por tamanho e peso.
- Cores com significado (não decorar): **laranja** `--fire` = ação principal (um `.btn.primary` por tela,
  demais em contorno) e item ativo; **âmbar** `--amber` = destaque e "hoje"; **vermelho** `--red` =
  urgência/atrasado/exclusão/erro; **verde**, **âmbar** e **vermelho** = acerto em questões; percentual
  de progresso do edital sempre em cor neutra; **azul água** `--water` = sons e destaques frios.
- Matérias usam cores de marca-texto (`INKS` em `src/lib/util.ts`) em pontos e barras finas; os
  assuntos estudados mantêm o marca-texto suave inteiro. **Flashcards** preserva os tokens e estilos originais.
- Abas sublinhadas (`.underline-tabs`) para trocar de seção; controle segmentado (`.seg`) para filtro ou modo de ver.
- Escala visual: tamanhos `28, 20, 16, 14, 13, 12 px`, pesos `400, 500, 600` e raios `6, 10, 14 px`
  (exceções: relógio, números grandes, boas-vindas e textos ajustáveis pelo usuário).
- Nada de rótulos em CAIXA ALTA, emojis como ícone ou gradientes decorativos. Ícones: `lucide-react`.
- Textos curtos, em português, voz ativa. Botão diz o que faz ("Salvar anotação", não "OK").
- Nunca use `alert/confirm/prompt`: use `ask()` de `src/lib/confirm.ts`.
- Padrões das telas internas: **Questões** separa *Resolver* (questão no topo + coluna lateral *Caderno* e *Acerto por matéria*) e *Desempenho*; o leitor de **Resumo** usa barra de uma linha com ações secundárias no menu de três pontos; **Redações** usa tema em até 2 linhas e faixa inline editável; **Navegador** mantém *Seus sites* e *Últimos acessados* (máx. 10, só local, filtrando URLs de login/token via `isSafeHistoryUrl`); **Notícias** usa abas sublinhadas por região, badge de UF e pré-abre a primeira sem marcar como lida; **Foco** traz relógio de 96 px, lista *Hoje* e cartão único de áudio; **Ajustes** tem navegação lateral com largura fixa de `720px` e amostras de cor circulares; no leitor de **PDF**, o cronômetro fica na barra de ferramentas (não flutuando sobre a página).

## Rodar e testar

```bash
npm ci
npm run dev                         # prévia da interface no navegador (sem recursos do Windows)
VITE_PREVIEW=1 npm run dev          # prévia com dados de exemplo
npm test                            # suíte de testes automatizados (node:test via tsx)
npx tsc --noEmit                    # checagem de tipos (deve passar sem erros)
npm run build && npm run electron   # app completo no Electron
```

## Como publicar uma versão nova (atualização automática)

**REGRA OBRIGATÓRIA:** sempre que qualquer atualização, melhoria ou correção for feita no app,
**incremente automaticamente** o campo `version` em `package.json` (ex.: `1.1.79` → `1.1.80`)
e adicione um resumo curto no topo de `release-notes.md` (português, para o usuário final) —
mesmo que o usuário não peça explicitamente para atualizar a versão. O workflow só dispara uma
nova build/release quando `package.json` muda na branch `main`.

1. Aumente `version` no `package.json` (ex.: `1.1.79` → `1.1.80`).
2. Escreva o que mudou no topo de `release-notes.md` (português, para o usuário final).
3. Envie para a branch `main`.

O GitHub Actions (`.github/workflows/release.yml`) roda `npm ci`, `npm test`, `npx tsc --noEmit`,
gera o instalador num Windows e publica em Releases `Vertice-Setup-X.Y.Z.exe` junto com
`Vertice-Setup-X.Y.Z.exe.sha256`. O app instalado verifica `PedroBomba01/vertice`
(campo `vertice.updateRepo` do `package.json`) ao abrir e a cada 6 h, baixa, valida o SHA-256 e
oferece "Reiniciar e atualizar". **Não mude o nome do arquivo do instalador nem o `updateRepo`.**

## Cuidados

- O instalador não tem assinatura digital: o "Controle Inteligente de Aplicativos" do Windows 11
  bloqueia o app se estiver ligado.
- Empacotamento: o processo principal do Electron (`electron/*.cjs`) não usa pacotes externos em
  tempo de execução (`dependencies: {}` no `package.json`); tudo que o front-end usa é embutido
  pelo Vite e fica em `devDependencies`.
- Notícias: `news:pci` em `electron/main.cjs` lê `https://www.pciconcursos.com.br/noticias/`,
  faz cache de horário de publicação (inclusive quando uma matéria não tem horário) e evita
  rebaixá-la repetidamente.
- Rádios e áudio: estações sem locução (`src/lib/audio.ts`), sons de ambiente por Web Audio e
  playlists de música do YouTube (`PlaylistHost.tsx`).
- IA no app: o widget "Perguntar à IA" (`BrowserAiWidget.tsx`) usa o Modo IA do Google via
  `<webview>` (sem SDK Gemini no Electron).
- Removidos a pedido do dono: antigo Pomodoro com ciclos/pausas, AnkiConnect, videoaulas
  (`vertice-video`/`videos`) e rotas `ai:explain`/`ai:generateFlashcards` no Electron.
- **Nunca salve capturas de tela do usuário no repositório.**
