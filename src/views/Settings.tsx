import { useEffect, useState, type CSSProperties } from 'react';
import { Download, FolderOpen, RotateCcw, Upload } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { collectPdfEntriesForBackup, executeBackupRestore } from '../lib/backup';
import { defaultSettings, emptyData } from '../lib/demo';
import { clearAllLocalPrefs } from '../lib/localPrefs';
import { useWeb } from '../lib/web';
import { useNews } from '../lib/news';
import { fmtMinutes, shortDate } from '../lib/util';
import type { FlashcardFormatColor, FlashcardSettings, Settings } from '../lib/types';
import {
  DEFAULT_DAY_ROLLOVER_HOUR,
  DEFAULT_FLASHCARD_SETTINGS,
  FORMAT_COLORS,
  flashcardColorVars,
  formatColorHex,
  parseLearningStepsDetailed,
  resolveFlashcardSettings,
} from '../lib/fsrs';
import { Toggle } from '../components/ui';
import { ask } from '../lib/confirm';
import Shortcuts from './Shortcuts';
import { getBindingLabel } from '../lib/keybindings';
import { useUpdate, updateText } from '../lib/update';
import { applyPwaUpdate, checkForPwaUpdate, usePwa } from '../lib/pwa';
import { PwaInstallPromptCard } from '../components/PwaBanners';
import { useIsMobile } from '../lib/useIsMobile';

type SettingsTabId = 'geral' | 'flashcards' | 'atalhos' | 'dados' | 'atualizacoes';

const SETTINGS_NAV: { id: SettingsTabId; label: string }[] = [
  { id: 'geral', label: 'Preferências' },
  { id: 'flashcards', label: 'Flashcards' },
  { id: 'atalhos', label: 'Atalhos' },
  { id: 'dados', label: 'Dados e backup' },
  { id: 'atualizacoes', label: 'Atualizações' },
];

function Stepper({ value, onChange, min, max, step = 1, fmt }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; fmt?: (v: number) => string }) {
  return (
    <div className="stepper">
      <button type="button" onClick={() => onChange(Math.max(min, value - step))} aria-label="Diminuir">−</button>
      <span className="num">{fmt ? fmt(value) : value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + step))} aria-label="Aumentar">+</button>
    </div>
  );
}

export default function SettingsView() {
  const s = useStore((x) => x.data.settings);
  const { updateSettings, updateFlashcardSettings, replaceData, restoreBackupData, notify, loadDemo, setSettingsTab } = useStore.getState();
  const tab = useStore((x) => x.settingsTab);
  const isMobile = useIsMobile();
  const visibleNav = isMobile ? SETTINGS_NAV.filter((item) => item.id !== 'atalhos') : SETTINGS_NAV;
  const activeTab: SettingsTabId = isMobile && tab === 'atalhos' ? 'geral' : tab;
  const set = (p: Partial<Settings>) => updateSettings(p);
  const fc = resolveFlashcardSettings(s.flashcards);
  const setFc = (p: Partial<FlashcardSettings>) => updateFlashcardSettings(p);
  const [learnStepsDraft, setLearnStepsDraft] = useState(fc.learningSteps);
  const [relearnStepsDraft, setRelearnStepsDraft] = useState(fc.relearningSteps);
  const [learnStepsErr, setLearnStepsErr] = useState<string | null>(null);
  const [relearnStepsErr, setRelearnStepsErr] = useState<string | null>(null);
  const [maxIntervalDraft, setMaxIntervalDraft] = useState(String(fc.maxIntervalDays));
  useEffect(() => { setLearnStepsDraft(fc.learningSteps); setLearnStepsErr(null); }, [fc.learningSteps]);
  useEffect(() => { setRelearnStepsDraft(fc.relearningSteps); setRelearnStepsErr(null); }, [fc.relearningSteps]);
  useEffect(() => { setMaxIntervalDraft(String(fc.maxIntervalDays)); }, [fc.maxIntervalDays]);

  const commitLearnSteps = () => {
    const clean = learnStepsDraft.trim();
    if (!clean) {
      setLearnStepsErr(null);
      setLearnStepsDraft(fc.learningSteps);
      return;
    }
    const parsed = parseLearningStepsDetailed(clean);
    if (!parsed.valid) {
      const msg = parsed.error || 'Passos de aprendizagem inválidos. Use m, h ou d (ex.: 1m 10m ou 10m 1d).';
      setLearnStepsErr(msg);
      notify(msg);
      return;
    }
    setLearnStepsErr(null);
    setLearnStepsDraft(parsed.normalized);
    setFc({ learningSteps: parsed.normalized });
  };
  const commitRelearnSteps = () => {
    const clean = relearnStepsDraft.trim();
    if (!clean) {
      setRelearnStepsErr(null);
      setRelearnStepsDraft(fc.relearningSteps);
      return;
    }
    const parsed = parseLearningStepsDetailed(clean);
    if (!parsed.valid) {
      const msg = parsed.error || 'Passos de reaprendizagem inválidos. Use m, h ou d (ex.: 10m ou 10m 1d).';
      setRelearnStepsErr(msg);
      notify(msg);
      return;
    }
    setRelearnStepsErr(null);
    setRelearnStepsDraft(parsed.normalized);
    setFc({ relearningSteps: parsed.normalized });
  };
  const commitMaxInterval = () => {
    const parsed = Number.parseInt(maxIntervalDraft.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setMaxIntervalDraft(String(fc.maxIntervalDays));
      return;
    }
    const clamped = Math.max(1, Math.min(36500, parsed));
    setMaxIntervalDraft(String(clamped));
    setFc({ maxIntervalDays: clamped });
  };

  const theme = s.theme || 'dark';
  const fcIsPaper = (fc.cardStyle ?? 'paper') === 'paper';
  const fcVars = flashcardColorVars(fc, fcIsPaper ? 'light' : theme) as CSSProperties;
  const boldKb = getBindingLabel('fc-ed:bold', s.keybindings);
  const italicKb = getBindingLabel('fc-ed:italic', s.keybindings);
  const underlineKb = getBindingLabel('fc-ed:underline', s.keybindings);
  const formatKbSummary = [boldKb, italicKb, underlineKb].filter(Boolean);
  const formatKbText = formatKbSummary.length
    ? `ao usar ${formatKbSummary.length > 1 ? `${formatKbSummary.slice(0, -1).join(', ')} e ${formatKbSummary[formatKbSummary.length - 1]}` : formatKbSummary[0]}`
    : 'ao formatar texto';

  const colorLabel = (id: FlashcardFormatColor) => FORMAT_COLORS.find((c) => c.id === id)?.label || id;

  const exportBackup = async () => {
    try {
      const currentData = useStore.getState().data;
      const pdfs = collectPdfEntriesForBackup(currentData);
      const payload = { ...currentData, flashcardLogs: [] };
      const res = await bridge.exportBackup(JSON.stringify(payload, null, 2), pdfs);
      if (!res.ok) {
        if (!res.canceled) {
          notify(`Não foi possível exportar o backup: ${res.error || 'erro desconhecido.'}`);
        }
        return;
      }
      if (res.skipped && res.skipped.length > 0) {
        notify(`Backup exportado, mas ${res.skipped.length} item(ns) ficaram de fora.`);
      } else {
        notify('Backup completo exportado.');
      }
    } catch (err: any) {
      notify(`Não foi possível exportar o backup: ${String(err?.message || err || 'erro desconhecido.')}`);
    }
  };
  const importBackup = async () => {
    const prepared = await bridge.importBackup();
    if (!prepared) return;
    const outcome = await executeBackupRestore(prepared, {
      confirm: () =>
        ask('Restaurar este backup?', {
          text: 'Os dados atuais serão substituídos pelos do arquivo.',
          action: 'Restaurar backup',
        }),
      applyExtras: (p) => bridge.applyBackupExtras(p),
      replaceData: async (raw) => {
        const merged = {
          ...emptyData(),
          ...raw,
          settings: { ...defaultSettings, ...((raw as any).settings || {}) },
        };
        await restoreBackupData(merged, { hasBackupLogs: typeof prepared.flashcardLogsRaw === 'string' });
      },
      reloadStorage: () => {
        useWeb.getState().reloadFromStorage();
        useNews.getState().reloadFromStorage();
      },
    });
    if (outcome.status === 'invalid') {
      notify('Esse arquivo não é um backup do Vértice.');
    } else if (outcome.status === 'restored') {
      if (outcome.skipped.length > 0) {
        notify(`Backup restaurado, mas ${outcome.skipped.length} item(ns) ficaram de fora.`);
      } else {
        notify('Backup restaurado.');
      }
    }
  };

  return (
    <div className="page settings-page-b7">
      <div className="page-head">
        <div>
          <h1>Ajustes</h1>
          <p>Preferências salvas {bridge.native ? 'neste computador' : 'neste aparelho'}</p>
        </div>
      </div>

      <div className="settings-b7">
        <nav className="settings-nav-b7" aria-label="Seções dos ajustes">
          {visibleNav.map((item) => (
            <button
              key={item.id}
              type="button"
              className={activeTab === item.id ? 'on' : ''}
              aria-current={activeTab === item.id ? 'page' : undefined}
              onClick={() => setSettingsTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="settings-content-b7">
          {activeTab === 'atalhos' ? (
            <Shortcuts embedded />
          ) : activeTab === 'flashcards' ? (
            <div className="settings">
              <section className="set-group">
                <h2 className="sec">Aparência dos cartões</h2>
                <div className="set-row">
                  <div>
                    <div className="t">Estilo do cartão</div>
                    <div className="d">Papel claro com cabeçalho azul, ou as cores do tema</div>
                  </div>
                  <div className="c">
                    <div className="seg" role="group" aria-label="Estilo do cartão">
                      <button aria-pressed={fcIsPaper} onClick={() => setFc({ cardStyle: 'paper' })}>Papel</button>
                      <button aria-pressed={!fcIsPaper} onClick={() => setFc({ cardStyle: 'theme' })}>Tema</button>
                    </div>
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="t">Cores automáticas por formatação</div>
                    <div className="d">Aplica a cor {formatKbText}</div>
                  </div>
                  <div className="c"><Toggle label="Cores por formatação" on={fc.semanticColors} onChange={(v) => setFc({ semanticColors: v })} /></div>
                </div>
                {fc.semanticColors && (
                  <>
                    <div className="set-row set-row-swatch">
                      <div>
                        <div className="t">Negrito</div>
                        <div className="d">{colorLabel(fc.boldColor)}</div>
                      </div>
                      <div className="c">
                        <FormatColorPicker label="Cor para negrito" value={fc.boldColor} theme={fcIsPaper ? 'light' : theme} onChange={(v) => setFc({ boldColor: v })} />
                      </div>
                    </div>
                    <div className="set-row set-row-swatch">
                      <div>
                        <div className="t">Itálico</div>
                        <div className="d">{colorLabel(fc.italicColor)}</div>
                      </div>
                      <div className="c">
                        <FormatColorPicker label="Cor para itálico" value={fc.italicColor} theme={fcIsPaper ? 'light' : theme} onChange={(v) => setFc({ italicColor: v })} />
                      </div>
                    </div>
                    <div className="set-row set-row-swatch">
                      <div>
                        <div className="t">Sublinhado</div>
                        <div className="d">{colorLabel(fc.underlineColor)}</div>
                      </div>
                      <div className="c">
                        <FormatColorPicker label="Cor para sublinhado" value={fc.underlineColor} theme={fcIsPaper ? 'light' : theme} onChange={(v) => setFc({ underlineColor: v })} />
                      </div>
                    </div>
                    <div className={`fc-settings-preview-b7${fcIsPaper ? ' paper' : ''}`} style={fcVars}>
                      <div className="fc-settings-preview-body fc-rich">
                        A <b>anulação</b> retroage; a <i>revogação</i> <u>não retroage</u>.
                      </div>
                      <div className="fc-settings-preview-cap">Prévia com as cores escolhidas</div>
                    </div>
                  </>
                )}
              </section>

              <section className="set-group">
                <h2 className="sec">Agendamento</h2>
                <div className="set-row">
                  <div><div className="t">Novos por dia</div><div className="d">Limite diário de cartões inéditos inseridos na fila.</div></div>
                  <div className="c"><Stepper value={fc.dailyNewLimit} min={0} max={200} step={5} onChange={(v) => setFc({ dailyNewLimit: v })} /></div>
                </div>
                <div className="set-row">
                  <div><div className="t">Revisões por dia</div><div className="d">Máximo de revisões vencidas exibidas por dia.</div></div>
                  <div className="c"><Stepper value={fc.dailyReviewLimit} min={20} max={1000} step={20} onChange={(v) => setFc({ dailyReviewLimit: v })} /></div>
                </div>
                <div className="set-row">
                  <div><div className="t">Retenção desejada</div><div className="d">Padrão do Anki: 90%.</div></div>
                  <div className="c"><Stepper value={Math.round(fc.desiredRetention * 100)} min={80} max={97} step={1} fmt={(v) => `${v}%`} onChange={(v) => setFc({ desiredRetention: Number((v / 100).toFixed(2)) })} /></div>
                </div>
                <div className="set-row">
                  <div><div className="t">Intervalo máximo (dias)</div><div className="d">Limite máximo para agendar uma revisão (padrão: 36500).</div></div>
                  <div className="c">
                    <input
                      type="number"
                      min={1}
                      max={36500}
                      className="field num"
                      style={{ width: 120 }}
                      value={maxIntervalDraft}
                      onChange={(e) => setMaxIntervalDraft(e.target.value)}
                      onBlur={commitMaxInterval}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                      placeholder="36500"
                    />
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="t">Ajustar à data da prova</div>
                    <div className="d">
                      {s.examDate
                        ? `Nenhum card vence depois de ${shortDate(s.examDate)}.`
                        : 'Defina a data da prova em Preferências para ativar esse limite.'}
                    </div>
                  </div>
                  <div className="c">
                    <Toggle
                      label="Ajustar à data da prova"
                      on={Boolean(fc.clampToExamDate)}
                      onChange={(v) => setFc({ clampToExamDate: v })}
                    />
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="t">Virada do dia dos flashcards</div>
                    <div className="d">Hora em que começa o próximo dia de revisão (padrão: 4h).</div>
                  </div>
                  <div className="c">
                    <Stepper
                      value={fc.dayRolloverHour ?? DEFAULT_DAY_ROLLOVER_HOUR}
                      min={0}
                      max={23}
                      step={1}
                      fmt={(v) => `${v}h`}
                      onChange={(v) => setFc({ dayRolloverHour: v })}
                    />
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="t">Passos de aprendizagem</div>
                    <div className="d">Aceita minutos (m), horas (h) e dias (d), ex.: 1m 10m ou 10m 1d.</div>
                    {learnStepsErr && <div className="d" style={{ color: 'var(--red)', marginTop: 4 }}>{learnStepsErr}</div>}
                  </div>
                  <div className="c">
                    <input
                      className="field"
                      style={{ width: 132 }}
                      value={learnStepsDraft}
                      onChange={(e) => { setLearnStepsDraft(e.target.value); if (learnStepsErr) setLearnStepsErr(null); }}
                      onBlur={commitLearnSteps}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                      placeholder="1m 10m"
                    />
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="t">Passos de reaprendizagem</div>
                    <div className="d">Quando você erra um card em revisão. Aceita m, h e d.</div>
                    {relearnStepsErr && <div className="d" style={{ color: 'var(--red)', marginTop: 4 }}>{relearnStepsErr}</div>}
                  </div>
                  <div className="c">
                    <input
                      className="field"
                      style={{ width: 132 }}
                      value={relearnStepsDraft}
                      onChange={(e) => { setRelearnStepsDraft(e.target.value); if (relearnStepsErr) setRelearnStepsErr(null); }}
                      onBlur={commitRelearnSteps}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                      placeholder="10m"
                    />
                  </div>
                </div>
                <div className="set-row">
                  <div><div className="t">Enterrar cards irmãos no mesmo dia</div><div className="d">Evita mostrar duas omissões (c1 e c2) da mesma frase no mesmo dia.</div></div>
                  <div className="c"><Toggle label="Enterrar irmãos" on={fc.burySiblings} onChange={(v) => setFc({ burySiblings: v })} /></div>
                </div>
                <div className="set-row">
                  <div><div className="t">Restaurar padrão dos flashcards</div><div className="d">Volta cores, estilo do cartão e parâmetros FSRS aos valores iniciais.</div></div>
                  <div className="c"><button className="btn" onClick={() => { setFc({ ...DEFAULT_FLASHCARD_SETTINGS }); notify('Ajustes de flashcards restaurados.'); }}><RotateCcw size={14} />Restaurar padrão</button></div>
                </div>
              </section>
            </div>
          ) : activeTab === 'dados' ? (
            <div className="settings">
              <section className="set-group">
                <h2 className="sec">Navegador</h2>
                <p>Sites abertos dentro do Vértice guardam login e cookies separados do seu navegador.</p>
                <div className="set-row">
                  <div><div className="t">Sair de todos os sites</div><div className="d">Apaga logins, cookies e cache do navegador do Vértice.</div></div>
                  <div className="c">
                    <button
                      className="btn"
                      disabled={!bridge.native}
                      onClick={async () => {
                        if (await ask('Sair de todos os sites?', { text: 'Você vai precisar entrar de novo no TEC e nos outros sites.', action: 'Sair dos sites' })) {
                          await bridge.clearWebData();
                          notify('Logins dos sites apagados.');
                        }
                      }}
                    >
                      Sair dos sites
                    </button>
                  </div>
                </div>
              </section>

              <section className="set-group">
                <h2 className="sec">Dados e backup</h2>
                <p>Tudo fica salvo {bridge.native ? 'neste computador' : 'neste aparelho'}. O backup exporta um arquivo .zip com seus dados, histórico de revisões, imagens dos flashcards e resumos, anotações dos PDFs e preferências locais.</p>
                <div className="set-row">
                  <div><div className="t">Backup</div><div className="d">Matérias, arquivos, anotações dos PDFs, flashcards (com imagens e histórico), questões, resumos (com imagens), redações, tarefas, atalhos de teclado, preferências e histórico de estudo.</div></div>
                  <div className="c">
                    <button className="btn" onClick={exportBackup}><Download size={14} />Exportar</button>
                    <button className="btn" onClick={importBackup}><Upload size={14} />Importar</button>
                  </div>
                </div>
                {bridge.native && (
                  <div className="set-row">
                    <div>
                      <div className="t">Backup automático semanal</div>
                      <div className="d">
                        {s.autoBackupDir
                          ? `Pasta: ${s.autoBackupDir}${s.autoBackupLastAt ? ` · Último em ${new Date(s.autoBackupLastAt).toLocaleDateString('pt-BR')}` : ''} · Mantém os 8 mais recentes.`
                          : 'Salva um arquivo .zip por semana na pasta escolhida, mantendo os 8 mais recentes.'}
                      </div>
                    </div>
                    <div className="c">
                      <button
                        className="btn"
                        onClick={async () => {
                          const dir = await bridge.pickBackupFolder();
                          if (!dir) return;
                          set({ autoBackupDir: dir, autoBackupEnabled: true });
                          notify('Pasta de backup automático definida.');
                        }}
                      >
                        <FolderOpen size={14} />Escolher pasta
                      </button>
                      <Toggle
                        label="Backup automático semanal"
                        on={Boolean(s.autoBackupEnabled && s.autoBackupDir)}
                        onChange={async (v) => {
                          if (v && !s.autoBackupDir) {
                            const dir = await bridge.pickBackupFolder();
                            if (!dir) return;
                            set({ autoBackupDir: dir, autoBackupEnabled: true });
                            notify('Backup automático semanal ativado.');
                            return;
                          }
                          set({ autoBackupEnabled: v });
                        }}
                      />
                    </div>
                  </div>
                )}
                {bridge.native && (
                  <div className="set-row">
                    <div><div className="t">Pasta dos dados</div></div>
                    <div className="c"><button className="btn" onClick={() => bridge.openDataFolder()}><FolderOpen size={14} />Abrir pasta</button></div>
                  </div>
                )}
                <div className="set-row">
                  <div><div className="t">Dados de exemplo</div><div className="d">Substitui tudo por um edital fictício para explorar.</div></div>
                  <div className="c">
                    <button
                      className="btn"
                      onClick={async () => {
                        if (await ask('Carregar dados de exemplo?', { text: 'Suas matérias, arquivos, flashcards, questões, resumos, redações, tarefas e histórico serão substituídos. Exporte um backup antes se quiser guardar.', action: 'Carregar exemplo' })) loadDemo();
                      }}
                    >
                      Carregar exemplo
                    </button>
                  </div>
                </div>
                <div className="set-row">
                  <div><div className="t">Apagar tudo</div><div className="d">Remove matérias, arquivos, flashcards, questões, resumos, redações, tarefas, abas, preferências e histórico.</div></div>
                  <div className="c">
                    <button
                      className="btn danger"
                      onClick={async () => {
                        if (await ask('Apagar todos os dados?', { text: `Matérias, arquivos, flashcards, questões, resumos, redações, tarefas, abas e histórico serão removidos ${bridge.native ? 'deste computador' : 'deste aparelho'}. Não dá para desfazer.`, action: 'Apagar dados', danger: true })) {
                          const cur = useStore.getState().data;
                          for (const pdf of cur.pdfs || []) { if (pdf.path) bridge.pdfNotesSet(pdf.path, []).catch(() => {}); }
                          for (const sum of cur.summaries || []) { bridge.summaryDeleteAssets(sum.id).catch(() => {}); }
                          for (const tr of cur.trash || []) {
                            if (tr.kind === 'pdf' && tr.doc.path) bridge.pdfNotesSet(tr.doc.path, []).catch(() => {});
                            if (tr.kind === 'summary') bridge.summaryDeleteAssets(tr.summary.id).catch(() => {});
                          }
                          bridge.fcLogsReplace([]).catch(() => {});
                          clearAllLocalPrefs();
                          useWeb.getState().reset();
                          useNews.getState().reset();
                          replaceData({
                            version: 1, subjects: [], tasks: [], sessions: [], stations: [], hiddenStations: [], lastAudio: undefined,
                            pdfs: [], openPdfIds: [], editalPdfId: undefined, playlists: [], essays: [], essayThemes: [],
                            questions: [], questionLogs: [], summaries: [], flashcards: [], flashcardLogs: [], lastStudied: undefined,
                            trash: [], settings: s, seeded: true, welcomed: true,
                          });
                          notify('Todos os dados foram apagados.');
                        }
                      }}
                    >
                      Apagar dados
                    </button>
                  </div>
                </div>
              </section>
            </div>
          ) : activeTab === 'atualizacoes' ? (
            <div className="settings">
              <UpdatesSection />
            </div>
          ) : (
            <div className="settings">
              <section className="set-group">
                <h2 className="sec">Você</h2>
                <p>Aparece na saudação e na contagem regressiva do Início.</p>
                <div className="set-row">
                  <div><div className="t">Aparência</div><div className="d">Alterne entre o fundo escuro e o modo claro de leitura.</div></div>
                  <div className="c">
                    <div className="seg" role="group" aria-label="Aparência">
                      <button aria-pressed={(s.theme || 'dark') === 'dark'} onClick={() => set({ theme: 'dark' })}>Escuro</button>
                      <button aria-pressed={s.theme === 'light'} onClick={() => set({ theme: 'light' })}>Claro</button>
                    </div>
                  </div>
                </div>
                <div className="set-row"><div><div className="t">Seu nome</div></div><div className="c"><input className="field" value={s.name} onChange={(e) => set({ name: e.target.value })} placeholder="Como quer ser chamado" /></div></div>
                <div className="set-row"><div><div className="t">Concurso ou prova</div></div><div className="c"><input className="field" value={s.exam} onChange={(e) => set({ exam: e.target.value })} placeholder="Ex.: Analista do TRF" /></div></div>
                <div className="set-row"><div><div className="t">Data da prova</div><div className="d">Mostra quantos dias faltam.</div></div><div className="c"><input type="date" className="field" value={s.examDate || ''} onChange={(e) => set({ examDate: e.target.value || undefined })} /></div></div>
                <div className="set-row"><div><div className="t">Meta diária</div><div className="d">Linha de referência no gráfico do Início.</div></div><div className="c"><Stepper value={s.goalMinutes} min={30} max={720} step={15} fmt={fmtMinutes} onChange={(v) => set({ goalMinutes: v })} /></div></div>
              </section>

              <section className="set-group">
                <h2 className="sec">Cronômetro</h2>
                <p>O cronômetro reconhece automaticamente a matéria que você está estudando e mantém a última matéria nas telas neutras.</p>
                <div className="set-row">
                  <div><div className="t">Cronômetro flutuante ao sair do app</div><div className="d">Mostra o cronômetro no canto da tela enquanto ele estiver contando e você usar outro programa.</div></div>
                  <div className="c"><Toggle label="Cronômetro flutuante" on={s.floatingTimer !== false} onChange={(v) => set({ floatingTimer: v })} /></div>
                </div>
              </section>

              <p className="faint" style={{ fontSize: 12 }}>Rádios: Venice Classic, France Musique, FIP Jazz, YourClassical, FluxFM, REYFM, Hunter.FM, MGT Gospel, Teomidia e Radio Swiss.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function FormatColorPicker({
  label,
  value,
  theme,
  onChange,
}: {
  label: string;
  value: FlashcardFormatColor;
  theme: 'dark' | 'light';
  onChange: (c: FlashcardFormatColor) => void;
}) {
  return (
    <div className="fc-swatch-row-b7" role="group" aria-label={label}>
      {FORMAT_COLORS.map((c) => {
        const hex = formatColorHex(c.id, theme);
        const active = value === c.id;
        return (
          <button
            key={c.id}
            type="button"
            className={`fc-swatch-circle${active ? ' on' : ''}`}
            aria-pressed={active}
            aria-label={c.label}
            title={c.label}
            onClick={() => onChange(c.id)}
            style={{
              background: c.id === 'default' ? 'var(--text-2)' : hex,
              color: c.id === 'default' ? 'var(--text-2)' : hex,
            }}
          />
        );
      })}
    </div>
  );
}

function UpdatesSection() {
  const u = useUpdate((x) => x.s);
  const pwa = usePwa();
  const releaseUrl = u?.releaseUrl || 'https://github.com/PedroBomba01/vertice/releases/latest';

  if (!bridge.native) {
    return (
      <section className="set-group">
        <h2 className="sec">Versão web e aplicativo</h2>
        <p>No navegador ou celular, o Vértice funciona sem internet e avisa quando houver versão nova.</p>
        <div className="set-row">
          <div>
            <div className="t">Versão web</div>
            <div className="d">
              {pwa.updateReady
                ? 'Nova versão pronta para aplicar.'
                : pwa.offline
                  ? 'Sem internet — usando versão salva no aparelho.'
                  : 'Você está na versão mais recente.'}
            </div>
          </div>
          <div className="c">
            {pwa.updateReady ? (
              <button className="btn primary" disabled={pwa.updating} onClick={() => void applyPwaUpdate()}>
                {pwa.updating ? 'Atualizando...' : 'Atualizar'}
              </button>
            ) : (
              <button className="btn" disabled={pwa.offline} onClick={() => checkForPwaUpdate()}>
                Procurar atualizações
              </button>
            )}
          </div>
        </div>
        <PwaInstallPromptCard />
      </section>
    );
  }

  return (
    <section className="set-group">
      <h2 className="sec">Atualizações</h2>
      <p>Versões novas são baixadas em segundo plano. Você escolhe a hora de reiniciar.</p>
      <div className="set-row">
        <div><div className="t">Versão {u?.current || ''}</div><div className="d">{updateText(u)}</div></div>
        <div className="c">
          {u?.state === 'error' && (
            <button className="btn ghost" onClick={() => bridge.external(releaseUrl)}>Baixar no GitHub</button>
          )}
          {u?.state === 'ready'
            ? <button className="btn primary" onClick={() => bridge.updateInstall()}>Reiniciar e atualizar</button>
            : <button className="btn" disabled={!bridge.native || u?.state === 'checking' || u?.state === 'downloading'} onClick={() => bridge.updateCheck()}>Procurar atualizações</button>}
        </div>
      </div>
      {u?.state === 'ready' && u.notes && <pre className="upd-notes">{u.notes}</pre>}
    </section>
  );
}
