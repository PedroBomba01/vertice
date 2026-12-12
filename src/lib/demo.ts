import type { Data, Flashcard, Settings } from './types';
import { addDays, newTopic, todayKey, uid } from './util';
import { DEFAULT_FLASHCARD_SETTINGS, createInitialFlashcardFields } from './fsrs';

export const defaultSettings: Settings = {
  name: '',
  exam: '',
  goalMinutes: 180,
  focus: 25,
  ankiFocus: 10,
  short: 5,
  long: 15,
  longEvery: 4,
  autoStart: false,
  chime: true,
  notifications: true,
  floatingTimer: true,
  theme: 'dark',
  flashcards: { ...DEFAULT_FLASHCARD_SETTINGS },
};

export const emptyData = (): Data => ({
  version: 1,
  subjects: [],
  tasks: [],
  shortcuts: [],
  sessions: [],
  stations: [],
  hiddenStations: [],
  pdfs: [],
  openPdfIds: [],
  editalPdfId: undefined,
  videos: [],
  playlists: [],
  lastAudio: undefined,
  essays: [],
  essayThemes: [],
  questions: [],
  summaries: [],
  flashcards: [],
  flashcardLogs: [],
  trash: [],
  settings: { ...defaultSettings, flashcards: { ...DEFAULT_FLASHCARD_SETTINGS } },
});

const DEMO_SVG_EXTINCAO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 250" width="680" height="250">
  <rect width="680" height="250" rx="12" fill="#0d0d0d" stroke="#2a2a2a" stroke-width="1.2"/>
  <rect x="215" y="20" width="250" height="44" rx="8" fill="#1b140d" stroke="#ff6a1f" stroke-width="1.5"/>
  <text x="340" y="47" fill="#ededed" font-family="system-ui, sans-serif" font-size="14" font-weight="600" text-anchor="middle">Extinção do Ato Administrativo</text>
  <line x1="340" y1="64" x2="340" y2="92" stroke="#5c5c5c" stroke-width="1.4"/>
  <line x1="115" y1="92" x2="565" y2="92" stroke="#5c5c5c" stroke-width="1.4"/>
  <line x1="115" y1="92" x2="115" y2="116" stroke="#5c5c5c" stroke-width="1.4"/>
  <line x1="340" y1="92" x2="340" y2="116" stroke="#5c5c5c" stroke-width="1.4"/>
  <line x1="565" y1="92" x2="565" y2="116" stroke="#5c5c5c" stroke-width="1.4"/>
  <rect x="26" y="116" width="178" height="108" rx="8" fill="#171111" stroke="#ff4b3e" stroke-width="1.3"/>
  <text x="115" y="142" fill="#ff7466" font-family="system-ui, sans-serif" font-size="13.5" font-weight="600" text-anchor="middle">Anulação</text>
  <text x="115" y="166" fill="#d4d4d4" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">Motivo: Ilegalidade</text>
  <text x="115" y="186" fill="#969696" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">Efeitos: Ex tunc (retroage)</text>
  <text x="115" y="206" fill="#969696" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">Adm. Pública ou Judiciário</text>
  <rect x="251" y="116" width="178" height="108" rx="8" fill="#18150c" stroke="#ffc233" stroke-width="1.3"/>
  <text x="340" y="142" fill="#ffc233" font-family="system-ui, sans-serif" font-size="13.5" font-weight="600" text-anchor="middle">Revogação</text>
  <text x="340" y="166" fill="#d4d4d4" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">Motivo: Mérito (conven.)</text>
  <text x="340" y="186" fill="#969696" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">Efeitos: Ex nunc (não retroage)</text>
  <text x="340" y="206" fill="#969696" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">Somente a Adm. Pública</text>
  <rect x="476" y="116" width="178" height="108" rx="8" fill="#0d1712" stroke="#3ddc84" stroke-width="1.3"/>
  <text x="565" y="142" fill="#3ddc84" font-family="system-ui, sans-serif" font-size="13.5" font-weight="600" text-anchor="middle">Cassação</text>
  <text x="565" y="166" fill="#d4d4d4" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">Beneficiário descumpre</text>
  <text x="565" y="186" fill="#969696" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">requisito para manter</text>
  <text x="565" y="206" fill="#969696" font-family="system-ui, sans-serif" font-size="11.5" text-anchor="middle">Ex.: licença cassada</text>
</svg>`;

const toUtf8Base64 = (svg: string) => {
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
};

export const DEMO_SUMMARY_ID_ATOS = 'demo-resumo-atos';
export const DEMO_SUMMARY_ASSETS: Record<string, Record<string, string>> = {
  [DEMO_SUMMARY_ID_ATOS]: {
    'imagens/extincao-atos.svg': toUtf8Base64(DEMO_SVG_EXTINCAO),
  },
};

export function createDemoSummaries(subjects: Data['subjects']) {
  const port = subjects.find((s) => s.name === 'Língua Portuguesa');
  const adm = subjects.find((s) => s.name === 'Direito Administrativo');
  const atosTopic = adm?.topics.find((t) => /atos administrativos/i.test(t.title));
  const poderesTopic = adm?.topics.find((t) => /poderes administrativos/i.test(t.title));
  const craseTopic = port?.topics.find((t) => /crase/i.test(t.title));
  const now = Date.now();

  return [
    {
      id: DEMO_SUMMARY_ID_ATOS,
      title: 'Atos Administrativos: requisitos, atributos e extinção',
      subjectId: adm?.id,
      topicIds: [atosTopic?.id, poderesTopic?.id].filter((x): x is string => Boolean(x)),
      source: 'claude' as const,
      sourceLabel: 'Claude Opus',
      status: 'a-conferir' as const,
      checkNotes: 'Conferir jurisprudência recente do STJ sobre prazo decadencial de 5 anos na anulação de atos nulos com má-fé.',
      createdAt: now - 3 * 86400000,
      updatedAt: now - 86400000,
      lastReadAt: now - 5 * 3600000,
      readCount: 3,
      content: `## Conceito e requisitos de validade

O **ato administrativo** é toda manifestação unilateral de vontade da Administração Pública (ou de quem lhe faça as vezes) que, agindo nessa qualidade, tenha por fim imediato adquirir, resguardar, transferir, modificar, extinguir e declarar direitos, ou impor obrigações aos administrados ou a si própria.

| Requisito | Natureza em regra | Pode convalidar? | Ponto cobrado em prova |
| --- | --- | --- | --- |
| **Competência** | Vinculado | Sim (salvo exclusiva) | É irrenunciável e imprescritível; admite delegação e avocação. |
| **Finalidade** | Vinculado | Não | Sempre busca o interesse público; desvio gera abuso de poder. |
| **Forma** | Vinculado | Sim (salvo essencial) | Em regra escrita; o silêncio só vale se a lei previr. |
| **Motivo** | Vinculado ou discricionário | Não | Pressuposto de fato e de direito; vincula pela Teoria dos Motivos Determinantes. |
| **Objeto** | Vinculado ou discricionário | Não (salvo plúrimo) | Conteúdo material do ato; deve ser lícito, possível e determinado. |

> **Súmula 473 do STF:** A Administração pode anular seus próprios atos, quando eivados de vícios que os tornam ilegais, porque deles não se originam direitos; ou revogá-los, por motivo de conveniência ou oportunidade, respeitados os direitos adquiridos, e ressalvada, em todos os casos, a apreciação judicial.

## Atributos dos atos administrativos

1. **Presunção de legitimidade e veracidade**
   1. Presente em **todos** os atos administrativos.
   2. É relativa (*juris tantum*): inverte o ônus da prova para o administrado.
2. **Imperatividade (poder extroverso)**
   1. Impõe obrigações a terceiros independentemente de concordância.
   2. Não existe em atos enunciativos (certidões, atestados) nem negociais (licenças, autorizações).
3. **Autoexecutoriedade**
   1. Permite à Administração executar diretamente suas decisões sem ordem judicial prévia.
   2. **Pegadinha clássica:** a cobrança de multa **não** tem autoexecutoriedade (exige execução fiscal).
4. **Tipicidade**
   1. Todo ato deve corresponder a figura previamente definida em lei.

## Extinção dos atos administrativos

![Comparativo entre anulação, revogação e cassação dos atos administrativos](imagens/extincao-atos.svg)

### Diferença rápida para não errar em questões

- **Anulação:** recai sobre ato **ilegal**; efeitos retroativos (*ex tunc*), resguardados terceiros de boa-fé.
- **Revogação:** recai sobre ato **válido e discricionário**; nunca pode ser feita pelo Judiciário no exercício da função jurisdicional.
- **Cassação:** o ato nasceu válido, mas o destinatário descumpriu condição para mantê-lo.
- **Caducidade:** lei superveniente torna incompatível a manutenção do ato anterior.
`,
    },
    {
      id: 'demo-resumo-crase',
      title: 'Crase: casos obrigatórios, proibidos e facultativos',
      subjectId: port?.id,
      topicIds: craseTopic ? [craseTopic.id] : [],
      source: 'gemini' as const,
      sourceLabel: 'Gemini 2.5 Pro',
      status: 'conferido' as const,
      createdAt: now - 6 * 86400000,
      updatedAt: now - 2 * 86400000,
      lastReadAt: now - 26 * 3600000,
      readCount: 5,
      content: `## Regra geral da crase

A crase é a fusão da **preposição "a"** (exigida pelo termo regente) com o **artigo definido feminino "a(s)"** ou com o **"a" inicial** dos pronomes demonstrativos *aquele(s), aquela(s), aquilo*.

> **Teste prático:** substitua o substantivo feminino por um masculino equivalente. Se o *"a"* virar **"ao"**, há crase. Ex.: *Fui **à** delegacia* → *Fui **ao** batalhão*.

## Casos em que a crase é obrigatória

1. **Locuções adverbiais, prepositivas e conjuntivas femininas:** *às vezes, à noite, à direita, à medida que, à proporção que, à força de*.
2. **Indicação de horas exatas:** *A prova começa **às 14h***.
   - Com as preposições *após, desde, entre, para*: **não** há crase (*desde as 14h*).
   - Com a preposição *até*: crase **facultativa** (*até as 14h* ou *até às 14h*).
3. **Expressão "à moda de" subentendida:** *Escreve **à** Machado de Assis* (mesmo diante de palavra masculina).

## Casos proibidos (pegadinhas frequentes)

| Situação | Exemplo correto | Motivo |
| --- | --- | --- |
| Antes de verbo | Começou **a estudar** cedo. | Verbo não admite artigo. |
| Antes de palavra masculina | Andou **a cavalo** / pago **a prazo**. | Masculino não aceita artigo *a*. |
| **"a" no singular + plural** | Refiro-me **a pessoas** experientes. | Falta o artigo *as* (seria *às pessoas*). |
| Entre palavras repetidas | Ficou **face a face** / **gota a gota**. | Expressão sem artigo. |
| Pronomes de tratamento | Dirigiu-se **a Vossa Excelência**. | Exceções: *à Senhora, à Senhorita, à Dona*. |

## Os 3 casos facultativos (mnemônico: **P-N-A**)

1. **P**ronome possessivo feminino no singular: *Entreguei o relatório **a / à** minha chefe.*
2. **N**ome próprio feminino (pessoa íntima): *Enviei o recado **a / à** Juliana.*
3. **A**pós a preposição **até**: *Caminhou até **a / à** porta do quartel.*
`,
    },
  ];
}

const ed: Record<string, string[]> = {
  'Língua Portuguesa': [
    '1 Compreensão e interpretação de textos', '2 Tipologia e gêneros textuais', '3 Ortografia oficial', '4 Acentuação gráfica',
    '5 Emprego das classes de palavras', '6 Sintaxe da oração e do período', '6.1 Termos essenciais da oração', '6.2 Orações coordenadas e subordinadas',
    '7 Pontuação', '8 Concordância nominal e verbal', '9 Regência nominal e verbal', '10 Emprego do sinal indicativo de crase', '11 Colocação pronominal', '12 Reescrita de frases e parágrafos',
  ],
  'Direito Constitucional': [
    '1 Constituição: conceito, classificação e elementos', '2 Princípios fundamentais', '3 Direitos e garantias fundamentais', '3.1 Direitos e deveres individuais e coletivos', '3.2 Remédios constitucionais',
    '4 Direitos sociais', '5 Nacionalidade', '6 Direitos políticos', '7 Organização político-administrativa do Estado', '8 Administração pública', '9 Poder Legislativo', '10 Poder Executivo', '11 Poder Judiciário',
  ],
  'Direito Administrativo': [
    '1 Estado, governo e administração pública', '2 Princípios da administração pública', '3 Organização administrativa', '4 Atos administrativos', '5 Poderes administrativos',
    '6 Licitações e contratos (Lei 14.133/2021)', '7 Agentes públicos', '8 Responsabilidade civil do Estado', '9 Improbidade administrativa', '10 Controle da administração pública',
  ],
  'Raciocínio Lógico': [
    '1 Proposições e conectivos', '2 Tabelas-verdade', '3 Equivalências e negações', '4 Diagramas lógicos', '5 Análise combinatória', '6 Probabilidade', '7 Porcentagem e juros', '8 Sequências e padrões',
  ],
  'Informática': [
    '1 Sistemas operacionais Windows', '2 Pacote Office: Word, Excel e PowerPoint', '3 Redes e internet', '4 Correio eletrônico', '5 Segurança da informação', '6 Computação em nuvem',
  ],
};

export function demoData(): Data {
  const inks = ['amarelo', 'laranja', 'vermelho', 'azul', 'verde'] as const;
  const weights = [2, 2, 2, 1, 1];
  const progress = [0.72, 0.46, 0.3, 0.62, 0.17];
  const subjects = Object.entries(ed).map(([name, lines], i) => {
    const topics = lines.map((l) => {
      const m = l.match(/^(\d+(?:\.\d+)*)\s+(.*)$/)!;
      const topic = newTopic(m[2], m[1].split('.').length - 1);
      if (name === 'Direito Administrativo' && /^Atos administrativos$/i.test(topic.title)) {
        topic.tecUrl = 'https://www.tecconcursos.com.br/questoes';
      }
      return topic;
    });
    const n = Math.round(topics.length * progress[i]);
    topics.slice(0, n).forEach((t, j) => {
      t.done = true;
      t.doneAt = Date.now() - j * 86400000;
    });
    return { id: uid(), name, ink: inks[i], weight: weights[i], topics };
  });

  const t = todayKey();
  const sessions = [];
  const profile = [210, 165, 0, 240, 190, 120, 95, 260, 180, 205, 30, 150, 230, 75];
  for (let d = 13; d >= 0; d--) {
    let left = profile[13 - d];
    let k = 0;
    while (left > 0) {
      const m = Math.min(25, left);
      const s = subjects[(d + k) % subjects.length];
      const [y, mo, dd] = addDays(t, -d).split('-').map(Number);
      sessions.push({ id: uid(), subjectId: s.id, start: new Date(y, mo - 1, dd, 8 + k, 0).getTime(), minutes: m });
      left -= m; k++;
    }
  }

  const tasks = [
    { title: 'Revisar crase e regência', subjectId: subjects[0].id, due: t, priority: 1 as const, done: false },
    { title: 'Resolver 30 questões de atos administrativos', subjectId: subjects[2].id, due: t, priority: 2 as const, done: false },
    { title: 'Ler art. 5º da CF em voz alta', subjectId: subjects[1].id, due: t, priority: 0 as const, done: true },
    { title: 'Fazer cartões do Anki de probabilidade', subjectId: subjects[3].id, due: addDays(t, 1), priority: 0 as const, done: false },
    { title: 'Simulado completo de domingo', due: addDays(t, 2), priority: 2 as const, done: false },
    { title: 'Mapa mental de organização administrativa', subjectId: subjects[2].id, due: addDays(t, 4), priority: 0 as const, done: false },
    { title: 'Corrigir redação da semana passada', due: addDays(t, -1), priority: 1 as const, done: false },
    { title: 'Assistir aula de segurança da informação', subjectId: subjects[4].id, priority: 0 as const, done: false },
  ].map((x, i) => ({ id: uid(), createdAt: Date.now() - i * 3600000, doneAt: x.done ? Date.now() : undefined, ...x }));

  const adm = subjects.find((s) => s.name === 'Direito Administrativo');
  const atosTopic = adm?.topics.find((t) => /atos administrativos/i.test(t.title));
  const port = subjects.find((s) => s.name === 'Língua Portuguesa');
  const craseTopic = port?.topics.find((t) => /crase/i.test(t.title));
  const now = Date.now();
  const baseCard = createInitialFlashcardFields(now);
  const demoFlashcards: Flashcard[] = [
    {
      id: uid(),
      kind: 'basic',
      front: 'Qual a diferença entre <b>Anulação</b> e <b>Revogação</b> dos atos administrativos quanto ao motivo, efeitos e competência?',
      back: '<b>Anulação</b>: motivo de <u>ilegalidade</u>, efeitos <i>ex tunc</i> (retroagem), feita pela <b>Administração ou Judiciário</b>.<br><br><b>Revogação</b>: motivo de <i>mérito</i> (conveniência e oportunidade), efeitos <i>ex nunc</i> (<u>não retroagem</u>), feita <u>somente pela Administração</u>.',
      extra: 'Súmula 473 do STF — respeitados sempre os direitos adquiridos na revogação.',
      subjectId: adm?.id,
      topicId: atosTopic?.id,
      tags: ['atos', 'sumula-473'],
      source: { kind: 'summary', id: DEMO_SUMMARY_ID_ATOS, title: 'Atos Administrativos: requisitos, atributos e extinção' },
      ...baseCard,
    },
    {
      id: uid(),
      noteId: 'demo-cloze-1',
      clozeIndex: 1,
      kind: 'cloze',
      front: 'Nos atos administrativos, a <b>convalidação</b> é admitida apenas nos vícios sanáveis de {{c1::<b>competência</b> (desde que <u>não exclusiva</u>)}} e {{c2::<b>forma</b> (desde que <u>não essencial</u>)}}.',
      back: '',
      extra: 'Finalidade, motivo e objeto <u>nunca</u> se convalidam em regra (salvo objeto plúrimo).',
      subjectId: adm?.id,
      topicId: atosTopic?.id,
      tags: ['atos', 'convalidacao'],
      source: { kind: 'summary', id: DEMO_SUMMARY_ID_ATOS, title: 'Atos Administrativos: requisitos, atributos e extinção' },
      ...baseCard,
      createdAt: now - 1000,
    },
    {
      id: uid(),
      kind: 'basic',
      front: 'A crase é <b>facultativa</b> em quais três casos clássicos cobrados em prova?',
      back: '1. Antes de <b>pronome possessivo feminino singular</b> (<i>refiro-me a / à minha irmã</i>).<br>2. Antes de <b>nome próprio feminino</b> (<i>entreguei a / à Maria</i>).<br>3. Depois da preposição <b>até</b> (<i>fui até a / à praça</i>).<br><br><u>Atenção</u>: se o possessivo estiver no plural sem o "s" no artigo, a crase é <u>proibida</u> (<i>a minhas amigas</i>).',
      subjectId: port?.id,
      topicId: craseTopic?.id,
      tags: ['crase', 'facultativa'],
      ...baseCard,
      createdAt: now - 2000,
    },
  ];

  return {
    version: 1,
    subjects,
    tasks,
    sessions,
    stations: [],
    summaries: createDemoSummaries(subjects),
    flashcards: demoFlashcards,
    flashcardLogs: [],
    seeded: true,
    shortcuts: [
      { id: uid(), name: 'Anki', kind: 'app', target: 'C:\\Users\\Você\\AppData\\Local\\Programs\\Anki\\anki.exe', icon: null, pinned: true },
      { id: uid(), name: 'QConcursos', kind: 'site', target: 'https://www.qconcursos.com', icon: null, pinned: true },
      { id: uid(), name: 'TEC Concursos', kind: 'site', target: 'https://www.tecconcursos.com.br', icon: null, pinned: true },
      { id: uid(), name: 'Planalto', kind: 'site', target: 'https://www.planalto.gov.br', icon: null, pinned: true },
      { id: uid(), name: 'YouTube', kind: 'site', target: 'https://www.youtube.com', icon: null },
      { id: uid(), name: 'Google Drive', kind: 'site', target: 'https://drive.google.com', icon: null },
      { id: uid(), name: 'Material PDF', kind: 'file', target: 'C:\\Users\\Você\\Documents\\Concurso', icon: null },
    ],
    settings: { ...defaultSettings, flashcards: { ...DEFAULT_FLASHCARD_SETTINGS }, name: '', exam: 'Analista Judiciário', examDate: addDays(t, 87) },
  };
}
