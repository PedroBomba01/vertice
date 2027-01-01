import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, Check, CheckCircle2, Copy, ExternalLink,
  FileCheck2, Globe, MoreHorizontal, PenTool, Plus, RotateCw, Search, Shuffle, Trash2, Wand2,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { useWeb } from '../lib/web';
import { bridge } from '../lib/bridge';
import { ask } from '../lib/confirm';
import { dayKey, parseJsonFromAiResponse, pct, shortDate, uid } from '../lib/util';
import type { Essay, EssayBanca, EssayCriterion, EssayReview, EssayThemeItem } from '../lib/types';
import { Empty, Modal, Select, useMenu } from '../components/ui';

/* ================= bancas e rubricas ================= */

interface BancaSpec {
  id: EssayBanca;
  name: string;
  shortName: string;
  defaultMaxScore: number;
  defaultMinLines: number;
  defaultMaxLines: number;
  description: string;
  criteria: { name: string; weight: number; detail: string }[];
}

const BANCAS: BancaSpec[] = [
  {
    id: 'cebraspe',
    name: 'Cebraspe (Cespe)',
    shortName: 'Cebraspe',
    defaultMaxScore: 30,
    defaultMinLines: 20,
    defaultMaxLines: 30,
    description: 'Dissertação expositiva ou argumentativa por quesitos (Apresentação, Conteúdo dos tópicos e desconto de Microestrutura por linha).',
    criteria: [
      { name: 'Apresentação e estrutura textual', weight: 0.10, detail: 'Legibilidade, respeito às margens, indicação de parágrafos e organização clara de introdução, desenvolvimento e conclusão.' },
      { name: 'Desenvolvimento do tema e atendimento aos quesitos', weight: 0.70, detail: 'Domínio do conteúdo, profundidade argumentativa, pertinência dos exemplos/dados e abordagem integral de todos os comandos da proposta.' },
      { name: 'Coesão, coerência e progressão temática', weight: 0.10, detail: 'Articulação entre períodos e parágrafos, uso adequado de conectivos e ausência de contradições ou repetições viciosas.' },
      { name: 'Modalidade escrita (norma-padrão / microestrutura)', weight: 0.10, detail: 'Grafia, acentuação, morfossintaxe (concordância, regência, crase, colocação pronominal) e pontuação.' },
    ],
  },
  {
    id: 'fgv',
    name: 'FGV',
    shortName: 'FGV',
    defaultMaxScore: 30,
    defaultMinLines: 20,
    defaultMaxLines: 30,
    description: 'Dissertação argumentativa com foco em abordagem crítica do tema, encadeamento lógico e domínio da norma culta.',
    criteria: [
      { name: 'Abordagem do tema e repertório argumentativo', weight: 0.40, detail: 'Recorte temático preciso, tese clara, seleção de argumentos consistentes e fundamentação concreta.' },
      { name: 'Estrutura dissertativa e progressão lógica', weight: 0.30, detail: 'Projeto de texto equilibrado, articulação entre parágrafos, coesão referencial/sequencial e fechamento conclusivo.' },
      { name: 'Correção gramatical e adequação vocabular', weight: 0.30, detail: 'Domínio da norma-padrão, precisão lexical, clareza sintática e pontuação.' },
    ],
  },
  {
    id: 'fcc',
    name: 'FCC',
    shortName: 'FCC',
    defaultMaxScore: 100,
    defaultMinLines: 20,
    defaultMaxLines: 30,
    description: 'Texto dissertativo-argumentativo com cobrança de posicionamento crítico, pertinência ao tema e rigor gramatical.',
    criteria: [
      { name: 'Conteúdo e desenvolvimento argumentativo', weight: 0.40, detail: 'Pertinência ao tema proposto, capacidade de análise crítica, consistência dos argumentos e autoria.' },
      { name: 'Estrutura e coesão textual', weight: 0.30, detail: 'Encadeamento de ideias, organização dos parágrafos, conectivos inter e intraparágrafos e coerência global.' },
      { name: 'Expressão e domínio da norma-padrão', weight: 0.30, detail: 'Correção gramatical, clareza, concisão, propriedade vocabular e pontuação.' },
    ],
  },
  {
    id: 'vunesp',
    name: 'Vunesp',
    shortName: 'Vunesp',
    defaultMaxScore: 100,
    defaultMinLines: 20,
    defaultMaxLines: 30,
    description: 'Dissertação em prosa na norma-padrão avaliada por Tema, Estrutura (gênero e coesão) e Expressão.',
    criteria: [
      { name: 'Tema e repertório argumentativo', weight: 0.35, detail: 'Atendimento ao recorte temático sem tangenciamento e sustentação consistente do ponto de vista.' },
      { name: 'Estrutura (gênero dissertativo e coesão)', weight: 0.35, detail: 'Progressão textual clara, articulação entre partes do texto e uso adequado dos recursos coesivos.' },
      { name: 'Expressão (modalidade e norma-padrão)', weight: 0.30, detail: 'Regência, concordância, pontuação, ortografia, acentuação e escolha lexical.' },
    ],
  },
  {
    id: 'aocp',
    name: 'Instituto AOCP',
    shortName: 'AOCP',
    defaultMaxScore: 30,
    defaultMinLines: 20,
    defaultMaxLines: 30,
    description: 'Muito presente em concursos militares e de segurança pública (CBM/PM). Avalia conhecimento do tema, estrutura, coesão e norma culta.',
    criteria: [
      { name: 'Atendimento e desenvolvimento do tema', weight: 0.35, detail: 'Compreensão da proposta, informatividade e argumentação pertinente aos comandos.' },
      { name: 'Coesão, coerência e tipologia textual', weight: 0.35, detail: 'Unidade temática, progressão lógica dos parágrafos e emprego correto de articuladores.' },
      { name: 'Domínio da modalidade escrita formal', weight: 0.30, detail: 'Ortografia, acentuação, concordância, regência, crase e pontuação.' },
    ],
  },
  {
    id: 'idecan',
    name: 'Idecan',
    shortName: 'Idecan',
    defaultMaxScore: 20,
    defaultMinLines: 20,
    defaultMaxLines: 30,
    description: 'Frequente em concursos de Corpo de Bombeiros e carreiras policiais. Foco em conteúdo técnico/atualidades e correção gramatical.',
    criteria: [
      { name: 'Domínio do conteúdo e atendimento ao tema', weight: 0.45, detail: 'Abordagem completa dos aspectos solicitados com argumentação fundamentada.' },
      { name: 'Organização textual, coesão e coerência', weight: 0.25, detail: 'Estruturação dos parágrafos, progressão de ideias e conectivos.' },
      { name: 'Norma-padrão da Língua Portuguesa', weight: 0.30, detail: 'Morfossintaxe, pontuação, ortografia e propriedade vocabular.' },
    ],
  },
  {
    id: 'livre',
    name: 'Livre / Outra banca',
    shortName: 'Livre',
    defaultMaxScore: 100,
    defaultMinLines: 20,
    defaultMaxLines: 30,
    description: 'Avaliação completa de dissertação para concursos públicos com nota máxima personalizável.',
    criteria: [
      { name: 'Desenvolvimento do tema e argumentação', weight: 0.35, detail: 'Tese, profundidade crítica, repertório e resposta aos comandos.' },
      { name: 'Estrutura, coesão e coerência', weight: 0.35, detail: 'Organização de introdução, desenvolvimento e conclusão, além do uso de conectivos.' },
      { name: 'Domínio da norma-padrão e clareza', weight: 0.30, detail: 'Gramática, pontuação, ortografia e precisão vocabular.' },
    ],
  },
];

const getBanca = (id: EssayBanca): BancaSpec => BANCAS.find((b) => b.id === id) || BANCAS[0];

/* ================= banco e gerador de temas ================= */

const AXES = [
  'Proteção Civil, Bombeiros e Desastres',
  'Segurança Pública e Direitos Fundamentais',
  'Meio Ambiente, Clima e Sustentabilidade',
  'Administração Pública, Ética e Cidadania',
  'Tecnologia, Saúde e Sociedade',
] as const;

interface PresetTheme {
  id: string;
  title: string;
  axis: string;
  banca: EssayBanca;
  motivatingTexts: string[];
  command: string;
}

const PRESET_THEMES: PresetTheme[] = [
  {
    id: 'cbm-prevencao-desastres',
    title: 'Gestão de riscos e prevenção de desastres naturais diante de eventos climáticos extremos no Brasil',
    axis: 'Proteção Civil, Bombeiros e Desastres',
    banca: 'cebraspe',
    motivatingTexts: [
      'A intensificação de eventos meteorológicos extremos — como chuvas torrenciais, deslizamentos de encostas e secas prolongadas — tem exigido que o Sistema Nacional de Proteção e Defesa Civil (PNPDEC, Lei nº 12.608/2012) transite de um modelo meramente reativo para uma cultura permanente de prevenção, mapeamento de áreas de risco e resiliência urbana.',
      'Nesse cenário, os Corpos de Bombeiros Militares desempenham papel central não apenas no socorro e salvamento, mas também na educação comunitária, no planejamento de contingência e na articulação com órgãos municipais e ambientais.',
    ],
    command: 'Redija um texto dissertativo acerca da gestão de riscos e prevenção de desastres no Brasil. Em seu texto, aborde necessariamente:\n1. os impactos do crescimento urbano desordenado no agravamento dos desastres socioambientais;\n2. a importância da integração entre prevenção, alerta precoce e resposta operacional do Corpo de Bombeiros Militar;\n3. medidas estruturais e educativas para fortalecer a resiliência das comunidades vulneráveis.',
  },
  {
    id: 'cbm-incendios-florestais',
    title: 'O combate aos incêndios florestais e a proteção dos biomas brasileiros: entre a fiscalização e a resposta operacional',
    axis: 'Proteção Civil, Bombeiros e Desastres',
    banca: 'aocp',
    motivatingTexts: [
      'Durante os períodos de estiagem severa, o Cerrado, o Pantanal e a Amazônia sofrem com o avanço de incêndios florestais de grandes proporções, que destroem a biodiversidade, comprometem a qualidade do ar provocando crises respiratórias na população e geram prejuízos econômicos e climáticos.',
      'A atuação integrada das brigadas florestais e dos Corpos de Bombeiros Militares, aliada ao uso de geotecnologias de monitoramento por satélite e ao manejo integrado do fogo, é indispensável para conter o problema.',
    ],
    command: 'Elabore uma dissertação argumentativa discutindo os desafios do enfrentamento aos incêndios florestais no Brasil. Aborde:\n1. as causas antrópicas e climáticas da propagação das queimadas;\n2. o papel estratégico do Corpo de Bombeiros Militar e do manejo integrado do fogo;\n3. políticas públicas de prevenção, responsabilização e educação ambiental.',
  },
  {
    id: 'cbm-cultura-prevencao-edificacoes',
    title: 'A cultura de prevenção contra incêndio e pânico em edificações e espaços de reunião de público',
    axis: 'Proteção Civil, Bombeiros e Desastres',
    banca: 'idecan',
    motivatingTexts: [
      'Grandes tragédias em locais de reunião de público evidenciaram no Brasil a necessidade de rigor técnico na fiscalização de edificações, culminando na Lei nº 13.425/2017 (Lei Kiss), que estabelece diretrizes gerais sobre medidas de prevenção e combate a incêndio e a desastres.',
      'Mais do que o cumprimento burocrático de normas técnicas, a segurança contra incêndio e pânico depende de projetos preventivos adequados, manutenção contínua de equipamentos e treinamento da população para situações de evacuação.',
    ],
    command: 'Redija um texto dissertativo-argumentativo sobre a importância da cultura preventiva contra incêndio e pânico nas cidades brasileiras, contemplando:\n1. o poder de polícia administrativa e de vistoria técnica exercido pelo Corpo de Bombeiros Militar;\n2. a corresponsabilidade de proprietários, gestores públicos e cidadãos na manutenção das medidas de segurança;\n3. a educação preventiva nas escolas e espaços coletivos como instrumento de preservação de vidas.',
  },
  {
    id: 'cbm-saude-mental-operacional',
    title: 'Saúde mental e valorização dos profissionais de segurança pública e salvamento diante do estresse operacional',
    axis: 'Proteção Civil, Bombeiros e Desastres',
    banca: 'fgv',
    motivatingTexts: [
      'Bombeiros militares e agentes de segurança pública lidam cotidianamente com ocorrências traumáticas, risco iminente à vida, privação de sono em regimes de plantão e elevada pressão social por respostas rápidas e sem falhas.',
      'A ausência de acompanhamento psicológico contínuo e de políticas institucionais de saúde ocupacional pode desencadear síndrome de burnout, transtorno de estresse pós-traumático e adoecimento silencioso na tropa.',
    ],
    command: 'Disserte sobre os desafios da preservação da saúde mental dos profissionais de salvamento e segurança pública, analisando:\n1. os fatores de risco inerentes à atividade operacional de urgência e emergência;\n2. a necessidade de desconstruir estigmas internos quanto à busca por apoio psicológico;\n3. diretrizes institucionais para assegurar qualidade de vida e eficiência na prestação do serviço público.',
  },
  {
    id: 'seg-direitos-humanos-eficiencia',
    title: 'Segurança pública cidadã: o equilíbrio entre eficiência operacional do Estado e respeito aos direitos fundamentais',
    axis: 'Segurança Pública e Direitos Fundamentais',
    banca: 'cebraspe',
    motivatingTexts: [
      'A Constituição Federal de 1988, em seu artigo 144, define a segurança pública como dever do Estado, direito e responsabilidade de todos, exercida para a preservação da ordem pública e da incolumidade das pessoas e do patrimônio.',
      'No Estado Democrático de Direito, a legitimidade das instituições militares e policiais repousa na estrita observância da legalidade, no uso proporcional da força, na inteligência investigativa e na confiança mútua com a comunidade.',
    ],
    command: 'Redija um texto dissertativo a respeito da segurança pública cidadã no Brasil. Aborde:\n1. a falsa dicotomia entre eficiência na preservação da ordem pública e garantia dos direitos humanos;\n2. a relevância do treinamento técnico continuado e do uso de tecnologia pelas corporações;\n3. a aproximação comunitária como fator de prevenção primária e redução de vulnerabilidades.',
  },
  {
    id: 'amb-crise-hidrica-saneamento',
    title: 'Segurança hídrica, saneamento básico e proteção das bacias hidrográficas no Brasil contemporâneo',
    axis: 'Meio Ambiente, Clima e Sustentabilidade',
    banca: 'fcc',
    motivatingTexts: [
      'Embora concentre cerca de 12% da água doce superficial do planeta, o Brasil convive com a distribuição desigual dos recursos hídricos, o assoreamento de nascentes, o desmatamento de matas ciliares e déficits históricos de coleta e tratamento de esgoto.',
      'A crise hídrica afeta simultaneamente o abastecimento humano, a geração de energia, a produção agrícola e as próprias operações de combate a incêndios urbanos e florestais.',
    ],
    command: 'Desenvolva um texto dissertativo-argumentativo sobre os caminhos para garantir a segurança hídrica no Brasil, abordando:\n1. a relação entre conservação de biomas, ciclo hidrológico e abastecimento urbano;\n2. a universalização do saneamento básico como questão de saúde pública e dignidade humana;\n3. o planejamento estatal e o uso racional da água diante das mudanças climáticas.',
  },
  {
    id: 'adm-etica-eficiencia-servico',
    title: 'Ética, transparência e eficiência na Administração Pública brasileira: o servidor como agente de transformação social',
    axis: 'Administração Pública, Ética e Cidadania',
    banca: 'vunesp',
    motivatingTexts: [
      'O artigo 37 da Constituição Federal submete a Administração Pública direta e indireta aos princípios de legalidade, impessoalidade, moralidade, publicidade e eficiência.',
      'Na prática cotidiana das instituições públicas — especialmente nas áreas essenciais de saúde, educação, defesa civil e segurança —, a conduta ética e o compromisso técnico do agente público determinam a qualidade do atendimento prestado ao cidadão.',
    ],
    command: 'Redija uma dissertação em prosa sobre a ética e a eficiência no serviço público, contemplando:\n1. o significado prático dos princípios da moralidade e da eficiência no atendimento à população;\n2. os mecanismos de controle social, transparência e responsabilização administrativa;\n3. a capacitação permanente do servidor público frente às demandas da sociedade contemporânea.',
  },
  {
    id: 'tec-desinformacao-emergencias',
    title: 'O impacto da desinformação digital em situações de crise sanitária e emergências de defesa civil',
    axis: 'Tecnologia, Saúde e Sociedade',
    banca: 'fgv',
    motivatingTexts: [
      'Durante desastres naturais, acidentes de grandes proporções e emergências de saúde pública, a velocidade de circulação de informações nas redes sociais pode tanto salvar vidas por meio de alertas oficiais quanto gerar pânico coletivo e dificultar o trabalho das equipes de resgate quando dominada por boatos.',
      'A comunicação pública clara, tempestiva e baseada em evidências técnicas tornou-se um componente estratégico de qualquer operação de gerenciamento de crises.',
    ],
    command: 'Elabore um texto dissertativo-argumentativo sobre os efeitos da desinformação em cenários de crise e emergência, abordando:\n1. os riscos que notícias falsas e alarmismo representam para operações de socorro e defesa civil;\n2. o papel da comunicação institucional oficial e dos sistemas de alerta à população;\n3. a educação midiática e a responsabilidade no compartilhamento de informações.',
  },
  {
    id: 'tec-ia-servico-publico',
    title: 'O uso da inteligência artificial na Administração Pública: entre a celeridade decisória e a proteção de direitos',
    axis: 'Tecnologia, Saúde e Sociedade',
    banca: 'cebraspe',
    motivatingTexts: [
      'A adoção de sistemas de inteligência artificial por órgãos públicos tem permitido automatizar triagens de atendimento, prever áreas de incidência criminal ou de desastres e otimizar o uso de recursos orçamentários.',
      'Entretanto, o emprego de algoritmos na esfera estatal exige transparência, supervisão humana, proteção de dados pessoais (LGPD) e prevenção contra vieses discriminatórios.',
    ],
    command: 'Redija um texto dissertativo acerca dos limites e potencialidades da inteligência artificial no setor público. Aborde:\n1. os ganhos de eficiência e capacidade preditiva nos serviços essenciais;\n2. os riscos éticos, de opacidade algorítmica e de violação à privacidade do cidadão;\n3. a necessidade de governança, controle humano e regulamentação.',
  },
  {
    id: 'mob-seguranca-viaria',
    title: 'Mobilidade urbana e segurança viária: desafios para a redução de sinistros de trânsito nas cidades brasileiras',
    axis: 'Proteção Civil, Bombeiros e Desastres',
    banca: 'aocp',
    motivatingTexts: [
      'Os sinistros de trânsito figuram entre as principais causas de acionamento de atendimento pré-hospitalar dos Corpos de Bombeiros e de sobrecarga dos leitos de urgência e ortopedia do Sistema Único de Saúde (SUS).',
      'Especialistas apontam que a redução sustentável da letalidade no trânsito exige engenharia de tráfego segura, transporte coletivo eficiente, fiscalização rigorosa e mudança comportamental de motoristas, motociclistas e pedestres.',
    ],
    command: 'Elabore uma dissertação argumentativa sobre a segurança viária e a mobilidade urbana no Brasil, contemplando:\n1. os impactos humanos, econômicos e hospitalares dos acidentes de trânsito;\n2. a importância da infraestrutura urbana segura e da atuação integrada de fiscalização e socorro;\n3. ações de educação para o trânsito e proteção aos usuários mais vulneráveis das vias.',
  },
  {
    id: 'soc-envelhecimento-populacional',
    title: 'O acelerado envelhecimento populacional brasileiro e seus impactos nas políticas de saúde, assistência e previdência',
    axis: 'Tecnologia, Saúde e Sociedade',
    banca: 'fcc',
    motivatingTexts: [
      'Os dados mais recentes do Censo Demográfico confirmam uma transição demográfica acelerada no Brasil, com estreitamento da base da pirâmide etária e crescimento expressivo da população com 60 anos ou mais.',
      'Essa nova configuração social demanda adaptação da infraestrutura urbana, ampliação das redes de cuidado continuado, combate ao etarismo e sustentabilidade dos sistemas de proteção social.',
    ],
    command: 'Desenvolva um texto dissertativo-argumentativo sobre os desafios do envelhecimento da população brasileira, abordando:\n1. as transformações demográficas e seus reflexos no mercado de trabalho e na previdência;\n2. a adaptação dos serviços públicos de saúde, acessibilidade e atendimento de emergência à pessoa idosa;\n3. a valorização social do idoso e o cumprimento do Estatuto da Pessoa Idosa.',
  },
  {
    id: 'amb-residuos-economia-circular',
    title: 'Gestão de resíduos sólidos, logística reversa e transição para a economia circular nos municípios brasileiros',
    axis: 'Meio Ambiente, Clima e Sustentabilidade',
    banca: 'vunesp',
    motivatingTexts: [
      'Apesar dos avanços trazidos pela Política Nacional de Resíduos Sólidos (Lei nº 12.305/2010), centenas de municípios brasileiros ainda enfrentam dificuldades para erradicar lixões a céu aberto e universalizar a coleta seletiva.',
      'O descarte inadequado de resíduos contamina lençóis freáticos, obstrui sistemas de drenagem urbana — agravando enchentes — e desperdiça materiais recicláveis que gerariam trabalho e renda.',
    ],
    command: 'Redija uma dissertação sobre a gestão de resíduos sólidos no Brasil contemporâneo, analisando:\n1. a relação entre descarte irregular de lixo, saúde pública e enchentes urbanas;\n2. a responsabilidade compartilhada entre poder público, empresas e consumidores na logística reversa;\n3. a inclusão socioeconômica dos catadores de materiais recicláveis.',
  },
  {
    id: 'seg-violencia-escolas',
    title: 'Prevenção à violência no ambiente escolar: entre o policiamento ostensivo e a construção de uma cultura de paz',
    axis: 'Segurança Pública e Direitos Fundamentais',
    banca: 'fgv',
    motivatingTexts: [
      'Episódios de violência e ameaças contra instituições de ensino mobilizaram forças de segurança pública, educadores e famílias em torno de protocolos de proteção escolar e monitoramento de redes digitais.',
      'Pesquisadores ressaltam que a segurança efetiva das escolas combina protocolos preventivos e rondas especializadas com acolhimento psicossocial, mediação de conflitos e combate ao bullying.',
    ],
    command: 'Disserte sobre os caminhos para assegurar um ambiente escolar seguro e acolhedor no Brasil, abordando:\n1. as causas multifatoriais da violência escolar, incluindo o extremismo e o cyberbullying;\n2. a atuação integrada entre patrulhas escolares, comunidade pedagógica e inteligência policial;\n3. o fortalecimento do apoio psicológico e da convivência democrática nas escolas.',
  },
  {
    id: 'cbm-primeiros-socorros-escolas',
    title: 'A obrigatoriedade de capacitação em primeiros socorros nas escolas e a redução de mortes evitáveis na infância',
    axis: 'Proteção Civil, Bombeiros e Desastres',
    banca: 'idecan',
    motivatingTexts: [
      'A Lei nº 13.722/2018 (Lei Lucas) tornou obrigatória a capacitação em noções básicas de primeiros socorros de professores e funcionários de estabelecimentos de ensino públicos e privados de educação básica e de recreação infantil.',
      'Manobras simples e imediatas, como a desobstrução de vias aéreas (manobra de Heimlich) e o reconhecimento de parada cardiorrespiratória antes da chegada do Corpo de Bombeiros ou do SAMU, são decisivas para salvar vidas.',
    ],
    command: 'Elabore um texto dissertativo-argumentativo sobre a importância da difusão de conhecimentos de primeiros socorros na sociedade, abordando:\n1. a relevância do tempo-resposta nos primeiros minutos de uma emergência médica ou engasgo;\n2. o papel pedagógico do Corpo de Bombeiros Militar na formação de professores e cidadãos;\n3. os desafios para fiscalizar e efetivar o cumprimento da Lei Lucas em todo o território nacional.',
  },
  {
    id: 'adm-ciberseguranca-estado',
    title: 'Cibersegurança e proteção de infraestruturas críticas do Estado diante da escalada de ataques digitais',
    axis: 'Administração Pública, Ética e Cidadania',
    banca: 'cebraspe',
    motivatingTexts: [
      'A digitalização dos serviços públicos e dos sistemas de comando e controle trouxe agilidade ao cidadão, mas também expôs redes governamentais, hospitais, tribunais e centrais de emergência a ataques de ransomware e espionagem.',
      'A resiliência cibernética deixou de ser um tema restrito à área de tecnologia da informação e passou a integrar a segurança nacional e a continuidade dos serviços públicos essenciais.',
    ],
    command: 'Redija um texto dissertativo sobre cibersegurança no setor público brasileiro. Aborde necessariamente:\n1. a vulnerabilidade das infraestruturas críticas e dos bancos de dados governamentais;\n2. os impactos da interrupção de sistemas digitais na prestação de serviços de urgência e cidadania;\n3. investimentos em defesa cibernética, protocolos de contingência e capacitação dos servidores.',
  },
  {
    id: 'soc-acessibilidade-emergencias',
    title: 'Acessibilidade urbana e inclusão de pessoas com deficiência nos planos de evacuação e resposta a emergências',
    axis: 'Administração Pública, Ética e Cidadania',
    banca: 'aocp',
    motivatingTexts: [
      'O Estatuto da Pessoa com Deficiência (Lei nº 13.146/2015) assegura o direito à acessibilidade e à proteção prioritária em situações de risco, emergência ou calamidade pública.',
      'Na prática, contudo, muitas edificações e vias públicas carecem de rotas de fuga acessíveis, alarmes visuais e sonoros adaptados e protocolos específicos de resgate para pessoas com mobilidade reduzida ou deficiência sensorial.',
    ],
    command: 'Disserte sobre a inclusão e a segurança de pessoas com deficiência nas cidades brasileiras, contemplando:\n1. as barreiras arquitetônicas e urbanísticas que limitam a autonomia e a segurança;\n2. a necessidade de normas de prevenção contra incêndio e pânico que contemplem a evacuação assistida;\n3. o compromisso do poder público e da sociedade com o desenho universal.',
  },
  {
    id: 'cbm-patrimonio-historico',
    title: 'A preservação do patrimônio histórico e cultural brasileiro contra incêndios e a degradação estrutural',
    axis: 'Proteção Civil, Bombeiros e Desastres',
    banca: 'vunesp',
    motivatingTexts: [
      'Incêndios em museus, arquivos públicos e centros históricos coloniais nos últimos anos resultaram na perda irreparável de acervos científicos, artísticos e documentais que compunham a memória nacional.',
      'A proteção de edificações históricas exige soluções técnicas de engenharia contra incêndio compatíveis com estruturas antigas, além de manutenção elétrica rigorosa e brigadas permanentes.',
    ],
    command: 'Elabore uma dissertação em prosa sobre a salvaguarda do patrimônio histórico e cultural no Brasil, abordando:\n1. o valor da memória histórica e científica para a identidade e a soberania de um país;\n2. as causas recorrentes de sinistros em museus e prédios tombados;\n3. a atuação preventiva do Corpo de Bombeiros, de órgãos de patrimônio e a destinação adequada de recursos públicos.',
  },
  {
    id: 'soc-seguranca-alimentar',
    title: 'Segurança alimentar, combate ao desperdício e adaptação da produção agrícola às mudanças climáticas',
    axis: 'Meio Ambiente, Clima e Sustentabilidade',
    banca: 'fcc',
    motivatingTexts: [
      'Mesmo sendo um dos maiores produtores mundiais de alimentos, o Brasil enfrenta o desafio de garantir acesso regular a uma alimentação saudável e nutritiva para parcelas vulneráveis da população.',
      'Eventos climáticos extremos, como secas e inundações, somados às perdas logísticas no transporte e comercialização, pressionam o preço dos alimentos e exigem políticas públicas coordenadas.',
    ],
    command: 'Redija um texto dissertativo-argumentativo sobre a segurança alimentar no Brasil, abordando:\n1. o paradoxo entre a elevada produção agropecuária e a persistência da insegurança alimentar;\n2. o impacto das alterações climáticas e do desperdício na cadeia de abastecimento;\n3. políticas de fortalecimento da agricultura familiar, estoques reguladores e proteção social.',
  },
];

function pickRandomThemesBatch(pool: PresetTheme[], excludeIds: Set<string>, count = 5): PresetTheme[] {
  if (pool.length <= count) return [...pool];
  let candidates = pool.filter((t) => !excludeIds.has(t.id));
  if (candidates.length < count) candidates = [...pool];
  const shuffled = [...candidates].sort(() => Math.random() - 0.5);
  // Prioriza variedade de eixos temáticos
  const chosen: PresetTheme[] = [];
  const usedAxes = new Set<string>();
  for (const t of shuffled) {
    if (chosen.length >= count) break;
    if (!usedAxes.has(t.axis)) {
      chosen.push(t);
      usedAxes.add(t.axis);
    }
  }
  for (const t of shuffled) {
    if (chosen.length >= count) break;
    if (!chosen.some((c) => c.id === t.id)) chosen.push(t);
  }
  return chosen;
}

/* ================= avaliação local e integração com IA ================= */

const CONNECTIVES = [
  'além disso', 'ademais', 'outrossim', 'nesse sentido', 'nesse contexto', 'sob essa ótica',
  'dessa forma', 'desse modo', 'assim', 'portanto', 'logo', 'por conseguinte', 'consequentemente',
  'entretanto', 'contudo', 'todavia', 'no entanto', 'porém', 'não obstante', 'embora', 'apesar de',
  'em suma', 'em síntese', 'por fim', 'diante do exposto', 'à luz de', 'com efeito', 'por outro lado',
  'primeiramente', 'em primeiro lugar', 'em segundo lugar', 'paralelamente', 'isto é', 'ou seja',
];

export function countEssayMetrics(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return { words: 0, chars: 0, paragraphs: 0, estimatedLines: 0, connectivesFound: [] as string[] };
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const chars = trimmed.length;
  const rawParagraphs = trimmed.split(/\n\s*\n+|\n/).map((p) => p.trim()).filter(Boolean);
  const paragraphs = rawParagraphs.length;
  // Em folha de redação manuscrita/padrão de concurso, cada linha comporta ~65 caracteres
  // e cada parágrafo ocupa ao menos o arredondamento de suas linhas.
  const estimatedLines = rawParagraphs.reduce((acc, p) => acc + Math.max(1, Math.ceil(p.length / 65)), 0);
  const lower = trimmed.toLowerCase();
  const connectivesFound = CONNECTIVES.filter((c) => new RegExp(`\\b${c.replace(/\s+/g, '\\s+')}\\b`, 'i').test(lower));
  return { words, chars, paragraphs, estimatedLines, connectivesFound };
}

function buildClaudeCorrectionPrompt(essay: Essay): string {
  const banca = getBanca(essay.banca);
  const criteriaJson = banca.criteria.map((c, idx) => ({
    id: `c${idx + 1}`,
    name: c.name,
    score: 0,
    maxScore: +(essay.maxScore * c.weight).toFixed(2),
    feedback: `Análise detalhada deste critério (${c.detail})`,
  }));

  return `Você é um examinador oficial sênior da banca ${banca.name}, especialista em correção de provas discursivas e redações de concursos públicos brasileiros (com ênfase em carreiras de Corpo de Bombeiros Militar, Segurança Pública e Administração Pública).

Avalie com rigor técnico, justiça e profundidade a redação abaixo.

=== PROPOSTA E PARÂMETROS ===
• Banca examinadora: ${banca.name}
• Nota máxima: ${essay.maxScore} pontos
• Limite de linhas exigido: mínimo de ${essay.minLines} e máximo de ${essay.maxLines} linhas (linhas estimadas do candidato: ${essay.linesCount})
• Tema: ${essay.theme}
${essay.axis ? `• Eixo temático: ${essay.axis}\n` : ''}${essay.motivatingTexts?.length ? `• Textos motivadores:\n${essay.motivatingTexts.map((t, i) => `  [Texto ${i + 1}] ${t}`).join('\n')}\n` : ''}${essay.command ? `• Comando / Quesitos obrigatórios:\n${essay.command}\n` : ''}
=== REDAÇÃO DO CANDIDATO ===
${essay.title ? `Título: ${essay.title}\n\n` : ''}${essay.content}
=============================

INSTRUÇÕES DE RESPOSTA:
Forneça sua correção completa EXCLUSIVAMENTE em um bloco JSON válido (sem comentários fora do JSON), seguindo exatamente esta estrutura para que eu possa importar o resultado diretamente no meu sistema de estudos (Vértice):

\`\`\`json
{
  "totalScore": 0,
  "maxScore": ${essay.maxScore},
  "summary": "Parecer geral detalhado da banca sobre a redação, avaliando atendimento ao tema, estrutura argumentativa, resposta aos quesitos e nível de prontidão para a prova.",
  "criteria": ${JSON.stringify(criteriaJson, null, 2)},
  "strengths": [
    "Ponto forte específico identificado no texto com exemplo de trecho",
    "Outro mérito argumentativo, estrutural ou normativo"
  ],
  "improvements": [
    "Ponto específico a melhorar (conteúdo, coesão ou estrutura) com orientação prática",
    "Outra recomendação objetiva para elevar a nota na banca ${banca.shortName}"
  ],
  "grammarCorrections": [
    {
      "excerpt": "trecho original com desvio ou imprecisão",
      "correction": "trecho corrigido na norma-padrão",
      "explanation": "explicação gramatical objetiva (regência, crase, pontuação, concordância, vocabulário)"
    }
  ],
  "rewriteSuggestion": "Sugestão de reescrita modelo de um parágrafo que pode ser aprimorado na redação do candidato, mantendo a ideia original em padrão nota máxima."
}
\`\`\``;
}

function buildClaudeThemePrompt(bancaId: EssayBanca, axis: string, customTopic: string, examName: string): string {
  const banca = getBanca(bancaId);
  return `Você é elaborador oficial de provas discursivas da banca ${banca.name} para o concurso "${examName || 'Corpo de Bombeiros Militar / Concursos Públicos'}".

Crie uma proposta inédita, atual e altamente realista de redação / prova discursiva no estilo exato da banca ${banca.name}.
• Eixo temático: ${axis}
${customTopic.trim() ? `• Assunto específico solicitado: ${customTopic.trim()}\n` : ''}
Responda EXCLUSIVAMENTE com um bloco JSON válido no formato abaixo para importação direta no aplicativo Vértice:

\`\`\`json
{
  "title": "Tema central da redação formulado no padrão da banca ${banca.shortName}",
  "axis": "${axis}",
  "banca": "${banca.id}",
  "motivatingTexts": [
    "Texto motivador 1 (contextualização normativa, estatística ou factual realista, 3 a 5 linhas).",
    "Texto motivador 2 (problematização ou perspectiva complementar para repertório)."
  ],
  "command": "Comando completo da questão discursiva no estilo ${banca.shortName}, incluindo 3 quesitos ou aspectos obrigatórios numerados (1, 2 e 3) que o candidato deve abordar."
}
\`\`\``;
}

interface EssayStructureCheck {
  estimatedLines: number;
  minLines: number;
  maxLines: number;
  lineStatus: 'under' | 'ok' | 'over';
  paragraphs: number;
  connectivesFound: string[];
  longSentences: { text: string; words: number }[];
}

function checkEssayStructure(essay: Essay): EssayStructureCheck {
  const m = countEssayMetrics(essay.content);
  const lineStatus: 'under' | 'ok' | 'over' =
    m.estimatedLines < essay.minLines
      ? 'under'
      : m.estimatedLines > essay.maxLines
        ? 'over'
        : 'ok';
  const sentences = essay.content
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const longSentences = sentences
    .map((text) => ({ text, words: text.split(/\s+/).filter(Boolean).length }))
    .filter((s) => s.words > 45);
  return {
    estimatedLines: m.estimatedLines,
    minLines: essay.minLines,
    maxLines: essay.maxLines,
    lineStatus,
    paragraphs: m.paragraphs,
    connectivesFound: m.connectivesFound,
    longSentences,
  };
}

/* ================= componente principal ================= */

export default function Essays() {
  const essays = useStore((s) => s.data.essays) || [];
  const customThemes = useStore((s) => s.data.essayThemes) || [];
  const examName = useStore((s) => s.data.settings.exam);
  const { addEssay, updateEssay, removeEssay, addEssayTheme, removeEssayTheme, go, notify } = useStore.getState();

  const [selectedId, setSelectedId] = useState<string | null>(() => essays[0]?.id || null);
  const [filterBanca, setFilterBanca] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'draft' | 'reviewed'>('all');
  const [query, setQuery] = useState('');
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [claudeModalEssay, setClaudeModalEssay] = useState<Essay | null>(null);

  useEffect(() => {
    if (selectedId && essays.some((e) => e.id === selectedId)) return;
    setSelectedId(essays[0]?.id || null);
  }, [essays, selectedId]);

  const allThemes = useMemo(() => {
    const custom: PresetTheme[] = customThemes.map((t) => ({
      id: t.id,
      title: t.title,
      axis: t.axis,
      banca: t.banca,
      motivatingTexts: t.motivatingTexts,
      command: t.command,
    }));
    return [...custom, ...PRESET_THEMES];
  }, [customThemes]);

  const filteredEssays = useMemo(() => {
    const q = query.trim().toLowerCase();
    return essays.filter((e) => {
      if (filterBanca !== 'all' && e.banca !== filterBanca) return false;
      if (filterStatus !== 'all' && e.status !== filterStatus) return false;
      if (q && !`${e.title} ${e.theme} ${e.content}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [essays, filterBanca, filterStatus, query]);

  const reviewedEssays = useMemo(() => essays.filter((e) => e.status === 'reviewed' && e.review), [essays]);
  const avgPct = useMemo(() => {
    if (!reviewedEssays.length) return 0;
    const sum = reviewedEssays.reduce((acc, e) => acc + pct(e.review!.totalScore, e.review!.maxScore), 0);
    return Math.round(sum / reviewedEssays.length);
  }, [reviewedEssays]);
  const bestEssay = useMemo(() => {
    if (!reviewedEssays.length) return null;
    return [...reviewedEssays].sort((a, b) => pct(b.review!.totalScore, b.review!.maxScore) - pct(a.review!.totalScore, a.review!.maxScore))[0];
  }, [reviewedEssays]);

  const activeEssay = essays.find((e) => e.id === selectedId) || null;

  const createFromTheme = (t: PresetTheme) => {
    const spec = getBanca(t.banca);
    const id = addEssay({
      title: '',
      theme: t.title,
      axis: t.axis,
      banca: t.banca,
      command: t.command,
      motivatingTexts: t.motivatingTexts,
      maxScore: spec.defaultMaxScore,
      minLines: spec.defaultMinLines,
      maxLines: spec.defaultMaxLines,
      content: '',
      linesCount: 0,
      wordsCount: 0,
      status: 'draft',
    });
    setSelectedId(id);
    setThemeModalOpen(false);
    notify('Nova folha de redação criada com o tema selecionado.');
  };

  const createBlankEssay = () => {
    const spec = getBanca('cebraspe');
    const id = addEssay({
      title: '',
      theme: 'Novo tema de redação',
      axis: AXES[0],
      banca: 'cebraspe',
      command: '',
      motivatingTexts: [],
      maxScore: spec.defaultMaxScore,
      minLines: spec.defaultMinLines,
      maxLines: spec.defaultMaxLines,
      content: '',
      linesCount: 0,
      wordsCount: 0,
      status: 'draft',
    });
    setSelectedId(id);
  };

  const handleDeleteEssay = async (e: Essay) => {
    const ok = await ask(`Mover “${e.title || e.theme}” para a lixeira?`, {
      text: 'A redação ficará guardada na aba Lixeira em Materiais caso queira recuperá-la depois.',
      action: 'Mover para a lixeira',
      danger: true,
    });
    if (ok) {
      removeEssay(e.id);
      notify('Redação enviada para a lixeira.');
    }
  };

  const headerSummary = (() => {
    const countPart = `${essays.length} ${essays.length === 1 ? 'redação' : 'redações'}`;
    if (essays.length === 0) return 'Nenhuma redação ainda';
    if (reviewedEssays.length === 0) return `${countPart} · nenhuma corrigida ainda`;
    const revPart = `${reviewedEssays.length} ${reviewedEssays.length === 1 ? 'corrigida' : 'corrigidas'}`;
    const bestPart = bestEssay?.review ? ` · melhor ${bestEssay.review.totalScore}/${bestEssay.review.maxScore}` : '';
    return `${countPart} · ${revPart} · média ${avgPct}%${bestPart}`;
  })();

  return (
    <div className="page essay-page">
      <div className="page-head essay-b3-head">
        <div>
          <h1>Redações</h1>
          <p className="num">{headerSummary}</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => setThemeModalOpen(true)}>
            <Wand2 />Temas
          </button>
          <button className={`btn${essays.length === 0 ? ' primary' : ''}`} onClick={createBlankEssay}>
            <Plus />Nova redação
          </button>
        </div>
      </div>

      {essays.length === 0 ? (
        <Empty
          icon={<PenTool size={20} />}
          title="Nenhuma redação escrita ainda"
          text="Sorteie um tema no padrão da sua banca (Cebraspe, FGV, AOCP, Idecan, FCC, Vunesp), escreva controlando o limite de 30 linhas e envie para correção detalhada no Claude."
        >
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => setThemeModalOpen(true)}><Wand2 />Temas de Redação</button>
            <button className="btn" onClick={createBlankEssay}><Plus />Redação em branco</button>
          </div>
        </Empty>
      ) : (
        <div className="essay-workspace">
          {/* Coluna esquerda: Histórico de redações */}
          <aside className="essay-sidebar" aria-label="Histórico de redações">
            <div className="essay-filters">
              <div className="essay-search">
                <Search size={14} />
                <input
                  className="field"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar tema ou texto…"
                  aria-label="Buscar redações"
                />
              </div>
              <div className="essay-filter-row">
                <Select
                  value={filterBanca}
                  onChange={setFilterBanca}
                  ariaLabel="Filtrar por banca"
                  options={[
                    { value: 'all', label: 'Todas as bancas' },
                    ...BANCAS.map((b) => ({ value: b.id, label: b.shortName })),
                  ]}
                />
                <Select
                  value={filterStatus}
                  onChange={(val) => setFilterStatus(val as any)}
                  ariaLabel="Filtrar por status"
                  options={[
                    { value: 'all', label: 'Todas' },
                    { value: 'reviewed', label: 'Corrigidas' },
                    { value: 'draft', label: 'Rascunhos' },
                  ]}
                />
              </div>
            </div>

            <div className="essay-list">
              {filteredEssays.length === 0 ? (
                <p className="faint" style={{ padding: '16px 10px', margin: 0, fontSize: 13 }}>
                  Nenhuma redação encontrada com esses filtros.
                </p>
              ) : (
                filteredEssays.map((e) => {
                  const isSel = e.id === activeEssay?.id;
                  const banca = getBanca(e.banca);
                  const rev = e.review;
                  const scorePct = rev ? pct(rev.totalScore, rev.maxScore) : null;
                  return (
                    <button
                      key={e.id}
                      className={`essay-item${isSel ? ' on' : ''}`}
                      onClick={() => setSelectedId(e.id)}
                    >
                      <div className="essay-item-top">
                        <span className="essay-item-meta">
                          {banca.shortName} · {shortDate(dayKey(e.createdAt))} · {e.linesCount} {e.linesCount === 1 ? 'linha' : 'linhas'}
                        </span>
                        {rev ? (
                          <span className={`essay-score-txt num${scorePct !== null && scorePct >= 80 ? ' go' : scorePct !== null && scorePct < 60 ? ' low' : ''}`}>
                            {rev.totalScore}/{rev.maxScore}
                          </span>
                        ) : (
                          <span className="essay-draft-txt">Rascunho</span>
                        )}
                      </div>
                      <div className="essay-item-title">{e.title || e.theme}</div>
                      {e.title && <div className="essay-item-sub">{e.theme}</div>}
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Coluna direita: Editor + Parecer da IA */}
          {activeEssay && (
            <EssayEditorAndReview
              key={activeEssay.id}
              essay={activeEssay}
              onUpdate={(patch) => updateEssay(activeEssay.id, patch)}
              onDelete={() => handleDeleteEssay(activeEssay)}
              onOpenClaude={() => setClaudeModalEssay(activeEssay)}
              onOpenThemes={() => setThemeModalOpen(true)}
            />
          )}
        </div>
      )}

      {themeModalOpen && (
        <ThemeBankModal
          themes={allThemes}
          customIds={new Set(customThemes.map((t) => t.id))}
          examName={examName}
          onPick={createFromTheme}
          onSaveCustom={(t) => {
            addEssayTheme(t);
            notify('Tema inédito salvo no seu banco de temas.');
          }}
          onDeleteCustom={(id) => removeEssayTheme(id)}
          onOpenBrowserClaude={() => {
            useWeb.getState().open('https://claude.ai/new', { title: 'Claude' });
            setThemeModalOpen(false);
            go('web');
          }}
          onClose={() => setThemeModalOpen(false)}
        />
      )}

      {claudeModalEssay && (
        <ClaudeCorrectionModal
          essay={claudeModalEssay}
          onApplyReview={(review) => {
            updateEssay(claudeModalEssay.id, { review, status: 'reviewed' });
            setClaudeModalEssay(null);
            notify('Correção do Claude salva no histórico da redação.');
          }}
          onOpenInAppBrowser={() => {
            const prompt = buildClaudeCorrectionPrompt(claudeModalEssay);
            navigator.clipboard?.writeText(prompt).catch(() => {});
            useWeb.getState().open('https://claude.ai/new', { title: 'Claude' });
            notify('Prompt copiado! Cole (Ctrl+V) no Claude e depois cole o resultado na redação.');
            go('web');
          }}
          onClose={() => setClaudeModalEssay(null)}
        />
      )}
    </div>
  );
}

/* ================= editor e painel de parecer ================= */

function EssayEditorAndReview({
  essay,
  onUpdate,
  onDelete,
  onOpenClaude,
  onOpenThemes,
}: {
  essay: Essay;
  onUpdate: (patch: Partial<Essay>) => void;
  onDelete: () => void;
  onOpenClaude: () => void;
  onOpenThemes: () => void;
}) {
  const { notify } = useStore.getState();
  const [tab, setTab] = useState<'texto' | 'proposta' | 'parecer'>(() => (essay.status === 'reviewed' && essay.review ? 'parecer' : 'texto'));
  const [editingPrompt, setEditingPrompt] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [structureOpen, setStructureOpen] = useState(false);
  const detailMenu = useMenu();
  const themeRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = themeRef.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [essay.id, essay.theme]);

  const banca = getBanca(essay.banca);
  const metrics = useMemo(() => countEssayMetrics(essay.content), [essay.content]);

  const handleContentChange = (content: string) => {
    const m = countEssayMetrics(content);
    onUpdate({
      content,
      linesCount: m.estimatedLines,
      wordsCount: m.words,
    });
  };

  const handleBancaChange = (newBanca: EssayBanca) => {
    const spec = getBanca(newBanca);
    onUpdate({
      banca: newBanca,
      maxScore: spec.defaultMaxScore,
      minLines: spec.defaultMinLines,
      maxLines: spec.defaultMaxLines,
    });
  };

  const openStructureCheck = () => {
    if (!essay.content.trim()) {
      notify('Escreva a redação antes de fazer a checagem de estrutura.');
      return;
    }
    setStructureOpen(true);
  };

  const lineStatus = metrics.estimatedLines === 0
    ? 'neutral'
    : metrics.estimatedLines < essay.minLines
      ? 'under'
      : metrics.estimatedLines > essay.maxLines
        ? 'over'
        : 'ok';

  const lineNumberArray = Array.from({ length: Math.max(essay.maxLines, metrics.estimatedLines, 30) }, (_, i) => i + 1);

  const lineProgressPct = essay.maxLines > 0 ? Math.min(100, Math.round((metrics.estimatedLines / essay.maxLines) * 100)) : 0;

  const openDetailMenu = (e: React.MouseEvent) => {
    detailMenu.open(e, [
      {
        label: 'Registrar nota manualmente',
        icon: <CheckCircle2 />,
        onClick: () => setManualOpen(true),
      },
      {
        label: 'Trocar tema',
        icon: <Wand2 />,
        onClick: onOpenThemes,
      },
      'sep',
      {
        label: 'Excluir redação',
        icon: <Trash2 />,
        danger: true,
        onClick: onDelete,
      },
    ]);
  };

  return (
    <section className="essay-detail essay-detail-b3">
      <div className="essay-detail-head-b3">
        <div className="essay-theme-row">
          <textarea
            ref={themeRef}
            className="essay-theme-input essay-theme-area"
            rows={1}
            value={essay.theme}
            onChange={(e) => onUpdate({ theme: e.target.value })}
            placeholder="Tema da redação…"
            aria-label="Tema da redação"
          />
          <button
            type="button"
            className="btn icon-only-btn"
            onClick={openDetailMenu}
            aria-label="Mais ações da redação"
            title="Mais ações (nota manual, trocar tema, excluir)"
          >
            <MoreHorizontal />
          </button>
        </div>

        <div className="essay-meta-strip">
          <div className="essay-head-kicker">
            <Select
              className="sm-select"
              value={essay.banca}
              onChange={(val) => handleBancaChange(val as EssayBanca)}
              ariaLabel="Banca examinadora"
              options={BANCAS.map((b) => ({ value: b.id, label: b.shortName }))}
            />
            <label className="inline-num-field">
              Nota máx.
              <input
                type="number"
                className="field num"
                min={10}
                max={1000}
                value={essay.maxScore}
                onChange={(e) => onUpdate({ maxScore: Math.max(1, Number(e.target.value) || banca.defaultMaxScore) })}
              />
            </label>
            <span className="essay-sep">·</span>
            <label className="inline-num-field">
              <input
                type="number"
                className="field num"
                min={5}
                max={60}
                value={essay.minLines}
                onChange={(e) => {
                  const nextMin = Math.max(1, Math.min(90, Number(e.target.value) || 20));
                  onUpdate(nextMin > essay.maxLines ? { minLines: nextMin, maxLines: nextMin } : { minLines: nextMin });
                }}
              />
              <span>a</span>
              <input
                type="number"
                className="field num"
                min={10}
                max={90}
                value={essay.maxLines}
                onChange={(e) => {
                  const nextMax = Math.min(90, Math.max(essay.minLines, Number(e.target.value) || 30));
                  onUpdate({ maxLines: nextMax });
                }}
              />
              <span>linhas</span>
            </label>
            <span className="essay-sep">·</span>
            <label className="inline-num-field">
              <input
                type="number"
                className="field num"
                min={0}
                max={300}
                placeholder="—"
                value={essay.durationMinutes || ''}
                onChange={(e) => onUpdate({ durationMinutes: Number(e.target.value) || undefined })}
              />
              <span>min</span>
            </label>
          </div>

          <div className="essay-head-actions">
            <button className="btn" onClick={openStructureCheck} title="Conferir linhas, parágrafos, conectivos e períodos longos">
              Checar estrutura
            </button>
            <button className="btn primary" onClick={onOpenClaude} title="Corrigir redação com o Claude">
              <Wand2 />Avaliar no Claude
            </button>
          </div>
        </div>
      </div>

      {/* Abas sublinhadas da redação (B3) */}
      <div className="underline-tabs essay-utabs" role="tablist" aria-label="Visualização da redação">
        <button type="button" role="tab" aria-selected={tab === 'texto'} className={`u-tab${tab === 'texto' ? ' on' : ''}`} onClick={() => setTab('texto')}>
          Folha de redação
        </button>
        <button type="button" role="tab" aria-selected={tab === 'proposta'} className={`u-tab${tab === 'proposta' ? ' on' : ''}`} onClick={() => setTab('proposta')}>
          Proposta e comando{(essay.command || essay.motivatingTexts?.length) ? ' •' : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'parecer'} className={`u-tab${tab === 'parecer' ? ' on' : ''}`} onClick={() => setTab('parecer')}>
          Parecer e nota{essay.review ? ` (${essay.review.totalScore}/${essay.review.maxScore})` : ''}
        </button>
      </div>

      <div className="essay-line-bar-strip num">
        <div className="essay-line-bar-left">
          <span className={`line-indicator ${lineStatus}`}>
            {metrics.estimatedLines} de {essay.maxLines} linhas
            {lineStatus === 'under' && ` · mínimo ${essay.minLines}`}
            {lineStatus === 'over' && ' · acima do limite'}
          </span>
          <div className={`essay-line-track ${lineStatus}`}>
            <i style={{ width: `${lineProgressPct}%` }} />
          </div>
        </div>
        <div className="essay-metrics">
          <span>{metrics.words} {metrics.words === 1 ? 'palavra' : 'palavras'}</span>
          <span>·</span>
          <span>{metrics.paragraphs} {metrics.paragraphs === 1 ? 'parágrafo' : 'parágrafos'}</span>
          <span>·</span>
          <span>{metrics.connectivesFound.length} {metrics.connectivesFound.length === 1 ? 'conectivo' : 'conectivos'}</span>
        </div>
      </div>

      {tab === 'texto' && (
        <div className="essay-editor-pane">
          {(essay.command || (essay.motivatingTexts && essay.motivatingTexts.length > 0)) && (
            <div className="essay-command-banner">
              <div className="essay-command-text">
                <b>Comando ({banca.shortName}):</b> {essay.command || essay.theme}
              </div>
              <button className="link" onClick={() => setTab('proposta')}>Ver textos motivadores</button>
            </div>
          )}

          <input
            className="field essay-title-field"
            value={essay.title}
            onChange={(e) => onUpdate({ title: e.target.value })}
            placeholder="Título da redação (opcional na maioria das bancas)"
            aria-label="Título da redação"
          />

          <div className="essay-lined-sheet">
            <div className="essay-line-numbers num" aria-hidden="true">
              {lineNumberArray.map((n) => (
                <span
                  key={n}
                  className={
                    n <= metrics.estimatedLines
                      ? n > essay.maxLines
                        ? 'over'
                        : 'filled'
                      : n === essay.minLines
                        ? 'min-mark'
                        : ''
                  }
                >
                  {n}
                </span>
              ))}
            </div>
            <textarea
              className="essay-textarea"
              style={{ minHeight: Math.max(540, lineNumberArray.length * 28 + 28) }}
              value={essay.content}
              onChange={(e) => handleContentChange(e.target.value)}
              placeholder={`Escreva ou cole sua redação aqui (${essay.minLines} a ${essay.maxLines} linhas)…\n\nDica: Separe os parágrafos com uma quebra de linha. O Vértice calcula automaticamente a estimativa de linhas manuscritas, palavras, parágrafos e conectivos empregados.`}
              rows={24}
              spellCheck
            />
          </div>
        </div>
      )}

      {tab === 'proposta' && (
        <div className="essay-proposal-pane">
          <div className="sec-row">
            <h2 className="sec">Textos motivadores e comando da questão</h2>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="link" onClick={onOpenThemes}>Trocar por outro tema</button>
              <button className="link" onClick={() => setEditingPrompt((v) => !v)}>
                {editingPrompt ? 'Concluir edição' : 'Editar proposta'}
              </button>
            </div>
          </div>

          {editingPrompt ? (
            <div className="essay-proposal-edit">
              <div>
                <label className="label">Eixo temático</label>
                <input
                  className="field"
                  value={essay.axis || ''}
                  onChange={(e) => onUpdate({ axis: e.target.value })}
                  placeholder="Ex.: Proteção Civil, Bombeiros e Desastres"
                />
              </div>
              <div>
                <label className="label">Textos motivadores (separe cada texto com uma linha em branco)</label>
                <textarea
                  className="field"
                  rows={6}
                  value={(essay.motivatingTexts || []).join('\n\n')}
                  onChange={(e) =>
                    onUpdate({
                      motivatingTexts: e.target.value
                        .split(/\n\s*\n+/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="Cole aqui os textos motivadores da proposta…"
                />
              </div>
              <div>
                <label className="label">Comando / Quesitos obrigatórios da questão</label>
                <textarea
                  className="field"
                  rows={5}
                  value={essay.command || ''}
                  onChange={(e) => onUpdate({ command: e.target.value })}
                  placeholder={'Ex.:\n1. impacto do crescimento urbano desordenado;\n2. papel preventivo e operacional do Corpo de Bombeiros Militar;\n3. medidas de educação comunitária.'}
                />
              </div>
            </div>
          ) : (
            <div className="essay-proposal-read">
              <div className="proposal-meta">
                <span>Banca: <b>{banca.name}</b></span>
                <span>·</span>
                <span>Eixo: <b>{essay.axis || 'Geral'}</b></span>
                <span>·</span>
                <span>Critério da banca: {banca.description}</span>
              </div>

              {essay.motivatingTexts && essay.motivatingTexts.length > 0 ? (
                <div className="proposal-texts">
                  {essay.motivatingTexts.map((t, i) => (
                    <div key={i} className="proposal-block">
                      <div className="proposal-block-lbl">Texto motivador {i + 1}</div>
                      <p>{t}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="faint">Nenhum texto motivador cadastrado nesta proposta. Clique em “Editar proposta” para adicionar.</p>
              )}

              <div className="proposal-command">
                <div className="proposal-block-lbl">Comando da questão discursiva</div>
                <pre>{essay.command || `Redija um texto dissertativo sobre "${essay.theme}", respeitando o limite de ${essay.minLines} a ${essay.maxLines} linhas.`}</pre>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'parecer' && (
        <div className="essay-review-pane">
          {!essay.review ? (
            <div className="essay-no-review">
              <h3>Esta redação ainda não foi corrigida</h3>
              <p>Você pode enviar para correção aprofundada usando sua assinatura do Claude, registrar sua nota manualmente ou conferir a estrutura do texto.</p>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 12 }}>
                <button className="btn" onClick={onOpenClaude}><Wand2 />Avaliar com o Claude</button>
                <button className="btn" onClick={openStructureCheck}><FileCheck2 />Checagem de estrutura</button>
                <button className="btn ghost" onClick={() => setManualOpen(true)}>Registrar nota manualmente</button>
              </div>
            </div>
          ) : (
            <ReviewDisplay
              essay={essay}
              review={essay.review}
              onReevaluateClaude={onOpenClaude}
              onEditManual={() => setManualOpen(true)}
            />
          )}
        </div>
      )}

      {structureOpen && (
        <StructureCheckModal
          check={checkEssayStructure(essay)}
          onClose={() => setStructureOpen(false)}
        />
      )}

      {manualOpen && (
        <ManualReviewModal
          essay={essay}
          onSave={(review) => {
            onUpdate({ review, status: 'reviewed' });
            setManualOpen(false);
            setTab('parecer');
            notify('Avaliação salva.');
          }}
          onClose={() => setManualOpen(false)}
        />
      )}
      {detailMenu.node}
    </section>
  );
}

function StructureCheckModal({
  check,
  onClose,
}: {
  check: EssayStructureCheck;
  onClose: () => void;
}) {
  const lineMsg = check.lineStatus === 'under'
    ? `Abaixo do mínimo de ${check.minLines} linhas.`
    : check.lineStatus === 'over'
      ? `Acima do máximo de ${check.maxLines} linhas.`
      : `Dentro da faixa de ${check.minLines} a ${check.maxLines} linhas.`;

  return (
    <Modal
      title="Checagem de estrutura"
      onClose={onClose}
      footer={(close) => <button className="btn primary" onClick={close}>Fechar</button>}
    >
      <div className="review-criteria-list">
        <div className="review-crit-card">
          <div className="review-crit-top">
            <b>Linhas</b>
            <span className="num">{check.estimatedLines} / {check.maxLines}</span>
          </div>
          <p>{lineMsg}</p>
        </div>

        <div className="review-crit-card">
          <div className="review-crit-top">
            <b>Parágrafos</b>
            <span className="num">{check.paragraphs}</span>
          </div>
          <p>
            {check.paragraphs >= 3 && check.paragraphs <= 5
              ? 'Divisão equilibrada entre introdução, desenvolvimento e conclusão.'
              : 'Prefira entre 3 e 5 parágrafos bem distribuídos.'}
          </p>
        </div>

        <div className="review-crit-card">
          <div className="review-crit-top">
            <b>Conectivos</b>
            <span className="num">{check.connectivesFound.length}</span>
          </div>
          <p>
            {check.connectivesFound.length > 0
              ? check.connectivesFound.join(', ')
              : 'Nenhum conectivo da lista identificado no texto.'}
          </p>
        </div>

        <div className="review-crit-card">
          <div className="review-crit-top">
            <b>Períodos longos (&gt; 45 palavras)</b>
            <span className="num">{check.longSentences.length}</span>
          </div>
          {check.longSentences.length === 0 ? (
            <p>Nenhum período acima de 45 palavras encontrado.</p>
          ) : (
            <ul className="review-ul" style={{ marginTop: 6 }}>
              {check.longSentences.map((s, i) => (
                <li key={i}>
                  <AlertCircle size={14} className="ic-amber" />
                  <span>
                    <b className="num">{s.words} palavras:</b> “{s.text.slice(0, 120)}{s.text.length > 120 ? '…' : ''}”
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ================= exibição do parecer e notas ================= */

function ReviewDisplay({
  essay,
  review,
  onReevaluateClaude,
  onEditManual,
}: {
  essay: Essay;
  review: EssayReview;
  onReevaluateClaude: () => void;
  onEditManual: () => void;
}) {
  const scorePct = pct(review.totalScore, review.maxScore);
  const sourceLabel = review.source === 'claude'
    ? 'Corrigida pelo Claude'
    : review.source === 'local'
      ? 'Diagnóstico estrutural local'
      : 'Avaliação registrada';

  return (
    <div className="review-report">
      <div className="review-score-banner">
        <div className="review-score-main">
          <div className="review-score-kicker">
            <span>{sourceLabel}</span>
            <span>·</span>
            <span>{getBanca(essay.banca).name}</span>
            <span>·</span>
            <span>{shortDate(dayKey(review.reviewedAt))}</span>
          </div>
          <div className="review-score-big num">
            <b>{review.totalScore}</b>
            <span>/ {review.maxScore} pts ({scorePct}%)</span>
          </div>
          <p className="review-summary">{review.summary}</p>
        </div>
        <div className="review-score-actions">
          <button className="btn primary sm" onClick={onReevaluateClaude}>
            <Wand2 />{review.source === 'claude' ? 'Nova correção no Claude' : 'Corrigir no Claude'}
          </button>
          <button className="btn sm" onClick={onEditManual}>
            Editar nota / parecer
          </button>
        </div>
      </div>

      {/* Critérios da banca */}
      {review.criteria.length > 0 && (
        <div className="review-section">
          <h3 className="sec">Notas por critério da banca</h3>
          <div className="review-criteria-list">
            {review.criteria.map((c) => {
              const cPct = pct(c.score, c.maxScore);
              return (
                <div key={c.id} className="review-crit-card">
                  <div className="review-crit-top">
                    <b>{c.name}</b>
                    <span className="num">{c.score} / {c.maxScore} pts</span>
                  </div>
                  <div className={`goal${cPct >= 80 ? ' met' : ''}`}>
                    <i style={{ width: `${Math.min(100, cPct)}%` }} />
                  </div>
                  {c.feedback && <p>{c.feedback}</p>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pontos fortes e pontos a melhorar */}
      <div className="grid-2 review-lists">
        <div className="review-box">
          <h3 className="sec">Pontos fortes</h3>
          {review.strengths.length === 0 ? (
            <p className="faint">Nenhum ponto forte listado.</p>
          ) : (
            <ul className="review-ul">
              {review.strengths.map((s, i) => (
                <li key={i}><CheckCircle2 size={14} className="ic-go" /><span>{s}</span></li>
              ))}
            </ul>
          )}
        </div>

        <div className="review-box">
          <h3 className="sec">O que melhorar para subir a nota</h3>
          {review.improvements.length === 0 ? (
            <p className="faint">Nenhuma recomendação pendente.</p>
          ) : (
            <ul className="review-ul">
              {review.improvements.map((s, i) => (
                <li key={i}><AlertCircle size={14} className="ic-amber" /><span>{s}</span></li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Correções gramaticais e microestruturais */}
      {review.grammarCorrections && review.grammarCorrections.length > 0 && (
        <div className="review-section">
          <h3 className="sec">Desvios gramaticais e ajustes de norma-padrão ({review.grammarCorrections.length})</h3>
          <div className="grammar-list">
            {review.grammarCorrections.map((g, i) => (
              <div key={i} className="grammar-row">
                <div className="grammar-pair">
                  <span className="g-wrong">“{g.excerpt}”</span>
                  <span className="g-arrow">→</span>
                  <span className="g-right">“{g.correction}”</span>
                </div>
                <div className="grammar-exp">{g.explanation}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sugestão de reescrita */}
      {review.rewriteSuggestion && (
        <div className="review-section">
          <h3 className="sec">Sugestão de reescrita / aprimoramento</h3>
          <div className="rewrite-box">
            <p>{review.rewriteSuggestion}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/* ================= modal: correção integrada com o Claude ================= */

function ClaudeCorrectionModal({
  essay,
  onApplyReview,
  onOpenInAppBrowser,
  onClose,
}: {
  essay: Essay;
  onApplyReview: (review: EssayReview) => void;
  onOpenInAppBrowser: () => void;
  onClose: () => void;
}) {
  const { notify } = useStore.getState();
  const prompt = useMemo(() => buildClaudeCorrectionPrompt(essay), [essay]);
  const [copied, setCopied] = useState(false);
  const [rawReply, setRawReply] = useState('');
  const [error, setError] = useState('');

  const copyPrompt = () => {
    navigator.clipboard?.writeText(prompt).catch(() => {});
    setCopied(true);
    notify('Prompt de correção copiado para a área de transferência.');
    setTimeout(() => setCopied(false), 2500);
  };

  const openClaudeExternal = () => {
    navigator.clipboard?.writeText(prompt).catch(() => {});
    setCopied(true);
    bridge.external('https://claude.ai/new');
    notify('Prompt copiado! Cole (Ctrl+V) no Claude.');
  };

  const importReply = () => {
    setError('');
    const trimmed = rawReply.trim();
    if (!trimmed) {
      setError('Cole a resposta do Claude no campo abaixo.');
      return;
    }
    const parsed = parseJsonFromAiResponse(trimmed);
    const banca = getBanca(essay.banca);
    if (parsed && typeof parsed === 'object') {
      const maxScore = Number(parsed.maxScore) || essay.maxScore;
      const criteria: EssayCriterion[] = Array.isArray(parsed.criteria)
        ? parsed.criteria.map((c: any, idx: number) => ({
            id: String(c.id || `c${idx + 1}`),
            name: String(c.name || banca.criteria[idx]?.name || `Critério ${idx + 1}`),
            score: Math.max(0, Number(c.score) || 0),
            maxScore: Math.max(1, Number(c.maxScore) || +(maxScore / (parsed.criteria.length || 3)).toFixed(2)),
            feedback: String(c.feedback || ''),
          }))
        : [];
      const totalScore = typeof parsed.totalScore === 'number'
        ? +parsed.totalScore.toFixed(2)
        : +criteria.reduce((a, b) => a + b.score, 0).toFixed(2);

      onApplyReview({
        reviewedAt: Date.now(),
        source: 'claude',
        totalScore,
        maxScore,
        summary: String(parsed.summary || 'Correção realizada pelo Claude.'),
        criteria,
        strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
        improvements: Array.isArray(parsed.improvements) ? parsed.improvements.map(String) : [],
        grammarCorrections: Array.isArray(parsed.grammarCorrections)
          ? parsed.grammarCorrections.map((g: any) => ({
              excerpt: String(g?.excerpt || ''),
              correction: String(g?.correction || ''),
              explanation: String(g?.explanation || ''),
            })).filter((g: any) => g.excerpt || g.correction)
          : [],
        rewriteSuggestion: parsed.rewriteSuggestion ? String(parsed.rewriteSuggestion) : undefined,
      });
      return;
    }

    // Caso o usuário tenha colado um texto livre do Claude sem JSON, salva o texto como parecer geral
    onApplyReview({
      reviewedAt: Date.now(),
      source: 'claude',
      totalScore: essay.review?.totalScore ?? 0,
      maxScore: essay.maxScore,
      summary: trimmed,
      criteria: banca.criteria.map((c, idx) => ({
        id: `c${idx + 1}`,
        name: c.name,
        score: 0,
        maxScore: +(essay.maxScore * c.weight).toFixed(2),
        feedback: c.detail,
      })),
      strengths: [],
      improvements: [],
      grammarCorrections: [],
    });
  };

  return (
    <Modal
      title="Corrigir redação com sua assinatura do Claude"
      onClose={onClose}
      wide
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!rawReply.trim()} onClick={importReply}>
            <Check />Salvar correção do Claude
          </button>
        </>
      )}
    >
      <div className="claude-flow">
        <div className="claude-step">
          <div className="claude-step-head">
            <b>1. Copie o comando de correção oficial ({getBanca(essay.banca).shortName}) e abra o Claude</b>
            <span className="faint" style={{ fontSize: 12 }}>Usa sua própria assinatura do Claude.ai sem custo extra de API</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 10px' }}>
            O prompt abaixo já inclui a sua redação, o tema, os textos motivadores e os critérios oficiais da banca {getBanca(essay.banca).name} formatados para o Claude devolver a nota por quesito, desvios gramaticais e reescrita.
          </p>
          <div className="claude-btns">
            <button className="btn primary" onClick={copyPrompt}>
              {copied ? <><Check />Prompt copiado</> : <><Copy />Copiar prompt completo</>}
            </button>
            <button className="btn" onClick={onOpenInAppBrowser} title="Copia o prompt e abre o Claude no navegador interno do Vértice">
              <Globe />Abrir Claude no Vértice
            </button>
            <button className="btn" onClick={openClaudeExternal} title="Copia o prompt e abre o Claude no seu navegador padrão (Chrome/Edge)">
              <ExternalLink />Abrir Claude no navegador padrão
            </button>
          </div>
          <details className="prompt-preview">
            <summary>Ver prompt gerado ({prompt.length} caracteres)</summary>
            <pre>{prompt}</pre>
          </details>
        </div>

        <div className="claude-step">
          <div className="claude-step-head">
            <b>2. Cole aqui a resposta do Claude</b>
          </div>
          <textarea
            className="field"
            rows={8}
            value={rawReply}
            onChange={(e) => setRawReply(e.target.value)}
            placeholder="Cole aqui a resposta (bloco JSON ou parecer) gerada pelo Claude…"
          />
          {error && <p style={{ color: 'var(--red)', fontSize: 12.5, margin: '6px 0 0' }}>{error}</p>}
        </div>
      </div>
    </Modal>
  );
}

/* ================= modal: banco e gerador de temas ================= */

function ThemeBankModal({
  themes,
  customIds,
  examName,
  onPick,
  onSaveCustom,
  onDeleteCustom,
  onOpenBrowserClaude,
  onClose,
}: {
  themes: PresetTheme[];
  customIds: Set<string>;
  examName: string;
  onPick: (t: PresetTheme) => void;
  onSaveCustom: (t: Omit<EssayThemeItem, 'id' | 'createdAt'>) => void;
  onDeleteCustom: (id: string) => void;
  onOpenBrowserClaude: () => void;
  onClose: () => void;
}) {
  const { notify } = useStore.getState();
  const [tab, setTab] = useState<'banco' | 'gerar' | 'criar'>('banco');
  const [fiveThemes, setFiveThemes] = useState<PresetTheme[]>(() => pickRandomThemesBatch(themes, new Set(), 5));

  const reloadFiveThemes = () => {
    const currentIds = new Set(fiveThemes.map((t) => t.id));
    setFiveThemes(pickRandomThemesBatch(themes, currentIds, 5));
  };

  const raffleOneTheme = () => {
    const pool = fiveThemes.length ? fiveThemes : themes;
    if (!pool.length) return;
    onPick(pool[Math.floor(Math.random() * pool.length)]);
  };

  // Estado do gerador com Claude
  const [genBanca, setGenBanca] = useState<EssayBanca>('cebraspe');
  const [genAxis, setGenAxis] = useState<string>(AXES[0]);
  const [genSubject, setGenSubject] = useState('');
  const [genReply, setGenReply] = useState('');

  // Estado de criação manual
  const [manTitle, setManTitle] = useState('');
  const [manBanca, setManBanca] = useState<EssayBanca>('cebraspe');
  const [manAxis, setManAxis] = useState<string>(AXES[0]);
  const [manTexts, setManTexts] = useState('');
  const [manCommand, setManCommand] = useState('');

  const themePrompt = useMemo(
    () => buildClaudeThemePrompt(genBanca, genAxis, genSubject, examName),
    [genBanca, genAxis, genSubject, examName],
  );

  const importGeneratedTheme = (startImmediately: boolean) => {
    const parsed = parseJsonFromAiResponse(genReply);
    if (!parsed || !parsed.title) {
      notify('Cole o JSON do tema gerado pelo Claude.');
      return;
    }
    const item: Omit<EssayThemeItem, 'id' | 'createdAt'> = {
      title: String(parsed.title),
      axis: String(parsed.axis || genAxis),
      banca: (BANCAS.some((b) => b.id === parsed.banca) ? parsed.banca : genBanca) as EssayBanca,
      motivatingTexts: Array.isArray(parsed.motivatingTexts) ? parsed.motivatingTexts.map(String) : [],
      command: String(parsed.command || ''),
    };
    onSaveCustom(item);
    const createdObj: PresetTheme = { id: uid(), ...item };
    if (startImmediately) {
      onPick(createdObj);
    } else {
      setFiveThemes((prev) => [createdObj, ...prev.slice(0, 4)]);
      setGenReply('');
      setTab('banco');
    }
  };

  const saveManualTheme = (startImmediately: boolean) => {
    if (!manTitle.trim()) return;
    const item: Omit<EssayThemeItem, 'id' | 'createdAt'> = {
      title: manTitle.trim(),
      axis: manAxis,
      banca: manBanca,
      motivatingTexts: manTexts.split(/\n\s*\n+/).map((s) => s.trim()).filter(Boolean),
      command: manCommand.trim(),
    };
    onSaveCustom(item);
    const createdObj: PresetTheme = { id: uid(), ...item };
    if (startImmediately) onPick(createdObj);
    else {
      setFiveThemes((prev) => [createdObj, ...prev.slice(0, 4)]);
      setTab('banco');
    }
  };

  return (
    <Modal
      title="Temas de Redação"
      onClose={onClose}
      wide
      footer={(close) => <button className="btn ghost" onClick={close}>Fechar</button>}
    >
      <div className="theme-modal-top">
        <div className="seg" role="tablist">
          <button role="tab" aria-pressed={tab === 'banco'} onClick={() => setTab('banco')}>
            5 temas aleatórios
          </button>
          <button role="tab" aria-pressed={tab === 'gerar'} onClick={() => setTab('gerar')}>
            Gerar inédito com Claude
          </button>
          <button role="tab" aria-pressed={tab === 'criar'} onClick={() => setTab('criar')}>
            Cadastrar proposta própria
          </button>
        </div>
      </div>

      {tab === 'banco' && (
        <div className="theme-bank-body">
          <div className="theme-bank-toolbar">
            <span className="muted" style={{ fontSize: 13 }}>
              5 temas de assuntos variados selecionados para treino
            </span>
            <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
              <button className="btn" onClick={reloadFiveThemes} title="Gerar 5 novos temas aleatórios">
                <RotateCw />Recarregar temas
              </button>
              <button className="btn primary" onClick={raffleOneTheme} title="Sortear um tema aleatório e começar a escrever">
                <Shuffle />Sortear tema
              </button>
            </div>
          </div>

          <div className="theme-cards">
            {fiveThemes.map((t) => {
              const banca = getBanca(t.banca);
              const isCustom = customIds.has(t.id);
              return (
                <div key={t.id} className="theme-card">
                  <div className="theme-card-meta">
                    <span>{banca.shortName}</span>
                    <span>·</span>
                    <span>{t.axis}</span>
                    {isCustom && <><span>·</span><span>Personalizado</span></>}
                  </div>
                  <h4>{t.title}</h4>
                  {t.command && <p className="theme-card-cmd">{t.command}</p>}
                  <div className="theme-card-acts">
                    <button className="btn primary sm" onClick={() => onPick(t)}>
                      <PenTool />Escrever sobre este tema
                    </button>
                    {isCustom && (
                      <button className="icon-btn sm" onClick={() => onDeleteCustom(t.id)} aria-label="Remover tema">
                        <Trash2 />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'gerar' && (
        <div className="claude-flow">
          <div className="grid-2">
            <div>
              <label className="label">Banca examinadora</label>
              <Select
                value={genBanca}
                onChange={(val) => setGenBanca(val as EssayBanca)}
                ariaLabel="Banca examinadora"
                options={BANCAS.map((b) => ({ value: b.id, label: b.name }))}
              />
            </div>
            <div>
              <label className="label">Eixo temático</label>
              <Select
                value={genAxis}
                onChange={setGenAxis}
                ariaLabel="Eixo temático"
                options={AXES.map((a) => ({ value: a, label: a }))}
              />
            </div>
          </div>
          <div>
            <label className="label">Recorte ou assunto específico (opcional)</label>
            <input
              className="field"
              value={genSubject}
              onChange={(e) => setGenSubject(e.target.value)}
              placeholder="Ex.: Atendimento pré-hospitalar, mudanças climáticas no Cerrado, ética militar…"
            />
          </div>
          <div className="claude-btns">
            <button
              className="btn primary"
              onClick={() => {
                navigator.clipboard?.writeText(themePrompt).catch(() => {});
                notify('Comando de geração de tema copiado!');
              }}
            >
              <Copy />1. Copiar comando para o Claude
            </button>
            <button
              className="btn"
              onClick={() => {
                navigator.clipboard?.writeText(themePrompt).catch(() => {});
                onOpenBrowserClaude();
              }}
            >
              <Globe />Abrir Claude no Vértice
            </button>
            <button
              className="btn"
              onClick={() => {
                navigator.clipboard?.writeText(themePrompt).catch(() => {});
                bridge.external('https://claude.ai/new');
              }}
            >
              <ExternalLink />Abrir Claude no navegador padrão
            </button>
          </div>
          <div>
            <label className="label">2. Cole aqui o JSON do tema gerado pelo Claude</label>
            <textarea
              className="field"
              rows={6}
              value={genReply}
              onChange={(e) => setGenReply(e.target.value)}
              placeholder="Cole a resposta do Claude aqui…"
            />
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn" disabled={!genReply.trim()} onClick={() => importGeneratedTheme(false)}>
              Salvar no banco de temas
            </button>
            <button className="btn primary" disabled={!genReply.trim()} onClick={() => importGeneratedTheme(true)}>
              Salvar e começar a escrever
            </button>
          </div>
        </div>
      )}

      {tab === 'criar' && (
        <div className="claude-flow">
          <div>
            <label className="label">Título / tema da proposta</label>
            <input
              className="field"
              value={manTitle}
              onChange={(e) => setManTitle(e.target.value)}
              placeholder="Ex.: O papel da Defesa Civil na prevenção de desastres urbanos"
            />
          </div>
          <div className="grid-2">
            <div>
              <label className="label">Banca</label>
              <Select
                value={manBanca}
                onChange={(val) => setManBanca(val as EssayBanca)}
                ariaLabel="Banca"
                options={BANCAS.map((b) => ({ value: b.id, label: b.name }))}
              />
            </div>
            <div>
              <label className="label">Eixo temático</label>
              <Select
                value={manAxis}
                onChange={setManAxis}
                ariaLabel="Eixo temático"
                options={AXES.map((a) => ({ value: a, label: a }))}
              />
            </div>
          </div>
          <div>
            <label className="label">Textos motivadores (opcional)</label>
            <textarea
              className="field"
              rows={4}
              value={manTexts}
              onChange={(e) => setManTexts(e.target.value)}
              placeholder="Separe os textos com uma linha em branco…"
            />
          </div>
          <div>
            <label className="label">Comando / Quesitos obrigatórios</label>
            <textarea
              className="field"
              rows={4}
              value={manCommand}
              onChange={(e) => setManCommand(e.target.value)}
              placeholder="1. ...&#10;2. ...&#10;3. ..."
            />
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn" disabled={!manTitle.trim()} onClick={() => saveManualTheme(false)}>
              Salvar no banco
            </button>
            <button className="btn primary" disabled={!manTitle.trim()} onClick={() => saveManualTheme(true)}>
              Salvar e escrever agora
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ================= modal: edição manual de nota e parecer ================= */

function ManualReviewModal({
  essay,
  onSave,
  onClose,
}: {
  essay: Essay;
  onSave: (review: EssayReview) => void;
  onClose: () => void;
}) {
  const banca = getBanca(essay.banca);
  const existing = essay.review;

  const [criteria, setCriteria] = useState<EssayCriterion[]>(() =>
    existing?.criteria?.length
      ? existing.criteria
      : banca.criteria.map((c, idx) => ({
          id: `c${idx + 1}`,
          name: c.name,
          score: +(essay.maxScore * c.weight * 0.8).toFixed(2),
          maxScore: +(essay.maxScore * c.weight).toFixed(2),
          feedback: '',
        })),
  );
  const [summary, setSummary] = useState(existing?.summary || '');
  const [strengthsText, setStrengthsText] = useState((existing?.strengths || []).join('\n'));
  const [improvementsText, setImprovementsText] = useState((existing?.improvements || []).join('\n'));

  const totalScore = +criteria.reduce((a, b) => a + (Number(b.score) || 0), 0).toFixed(2);

  const submit = () => {
    onSave({
      reviewedAt: Date.now(),
      source: existing?.source === 'claude' ? 'claude' : 'manual',
      totalScore,
      maxScore: essay.maxScore,
      summary: summary.trim() || 'Avaliação registrada.',
      criteria,
      strengths: strengthsText.split('\n').map((s) => s.trim()).filter(Boolean),
      improvements: improvementsText.split('\n').map((s) => s.trim()).filter(Boolean),
      grammarCorrections: existing?.grammarCorrections || [],
      rewriteSuggestion: existing?.rewriteSuggestion,
    });
  };

  return (
    <Modal
      title="Editar notas e parecer da redação"
      onClose={onClose}
      wide
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" onClick={submit}>Salvar avaliação ({totalScore} / {essay.maxScore})</button>
        </>
      )}
    >
      <div className="claude-flow">
        <div>
          <span className="label">Notas por critério ({banca.name})</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {criteria.map((c, idx) => (
              <div key={c.id} className="manual-crit-row">
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>{c.name}</div>
                  <input
                    className="field"
                    style={{ marginTop: 4 }}
                    value={c.feedback}
                    onChange={(e) =>
                      setCriteria((prev) => prev.map((x, i) => (i === idx ? { ...x, feedback: e.target.value } : x)))
                    }
                    placeholder="Observação sobre este critério (opcional)"
                  />
                </div>
                <div className="manual-crit-score num">
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    max={c.maxScore}
                    className="field num"
                    value={c.score}
                    onChange={(e) =>
                      setCriteria((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, score: Math.min(x.maxScore, Math.max(0, Number(e.target.value) || 0)) } : x)),
                      )
                    }
                  />
                  <span className="faint">/ {c.maxScore}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <label className="label">Parecer geral</label>
          <textarea
            className="field"
            rows={4}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Síntese da avaliação da redação…"
          />
        </div>
        <div className="grid-2">
          <div>
            <label className="label">Pontos fortes (um por linha)</label>
            <textarea
              className="field"
              rows={4}
              value={strengthsText}
              onChange={(e) => setStrengthsText(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Pontos a melhorar (um por linha)</label>
            <textarea
              className="field"
              rows={4}
              value={improvementsText}
              onChange={(e) => setImprovementsText(e.target.value)}
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}
