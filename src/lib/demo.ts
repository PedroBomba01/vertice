import type { Data, Settings } from './types';
import { addDays, newTopic, todayKey, uid } from './util';

export const defaultSettings: Settings = {
  name: '',
  exam: '',
  goalMinutes: 180,
  focus: 25,
  short: 5,
  long: 15,
  longEvery: 4,
  autoStart: false,
  chime: true,
  notifications: true,
  theme: 'dark',
};

export const emptyData = (): Data => ({
  version: 1, subjects: [], tasks: [], shortcuts: [], sessions: [], stations: [], settings: { ...defaultSettings },
});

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
      return newTopic(m[2], m[1].split('.').length - 1);
    });
    const n = Math.round(topics.length * progress[i]);
    topics.slice(0, n).forEach((t, j) => {
      t.done = true;
      t.revisions = j % 4 === 0 ? 2 : j % 3 === 0 ? 1 : j % 5 === 0 ? 3 : 1;
      t.qTotal = 20 + ((j * 7) % 30);
      t.qRight = Math.round(t.qTotal * (0.58 + ((j * 13) % 35) / 100));
      t.doneAt = Date.now() - j * 86400000;
    });
    if (topics[n]) { topics[n].qTotal = 10; topics[n].qRight = 5; }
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

  return {
    version: 1,
    subjects,
    tasks,
    sessions,
    stations: [],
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
    settings: { ...defaultSettings, name: '', exam: 'Analista Judiciário', examDate: addDays(t, 87) },
  };
}
