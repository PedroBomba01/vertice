import { useEffect, useState, type CSSProperties } from 'react';
import { Download, FolderOpen, RotateCcw, Upload } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { defaultSettings, emptyData } from '../lib/demo';
import { clearAllLocalPrefs } from '../lib/localPrefs';
import { useWeb } from '../lib/web';
import { useNews } from '../lib/news';
import { fmtMinutes } from '../lib/util';
import type { FlashcardFormatColor, FlashcardSettings, Settings } from '../lib/types';
import {
  DEFAULT_FLASHCARD_SETTINGS,
  FORMAT_COLORS,
  flashcardColorVars,
  formatColorHex,
  resolveFlashcardSettings,
} from '../lib/fsrs';
import { Toggle } from '../components/ui';
import { ask } from '../lib/confirm';
import Shortcuts from './Shortcuts';
import { getBindingLabel } from '../lib/keybindings';
import { useUpdate, updateText } from '../lib/update';

function Stepper({ value, onChange, min, max, step = 1, fmt }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; fmt?: (v: number) => string }) {
  return (
    <div className="stepper">
      <button onClick={() => onChange(Math.max(min, value - step))} aria-label="Diminuir">−</button>
      <span className="num">{fmt ? fmt(value) : value}</span>
      <button onClick={() => onChange(Math.min(max, value + step))} aria-label="Aumentar">+</button>
    </div>
  );
}

export default function SettingsView() {
  const s = useStore((x) => x.data.settings);
  const { updateSettings, updateFlashcardSettings, replaceData, notify, loadDemo, setSettingsTab } = useStore.getState();
  const tab = useStore((x) => x.settingsTab);
  const set = (p: Partial<Settings>) => updateSettings(p);
  const fc = resolveFlashcardSettings(s.flashcards);
  const setFc = (p: Partial<FlashcardSettings>) => updateFlashcardSettings(p);
  const [learnStepsDraft, setLearnStepsDraft] = useState(fc.learningSteps);
  const [relearnStepsDraft, setRelearnStepsDraft] = useState(fc.relearningSteps);
  const [maxIntervalDraft, setMaxIntervalDraft] = useState(String(fc.maxIntervalDays));
  useEffect(() => { setLearnStepsDraft(fc.learningSteps); }, [fc.learningSteps]);
  useEffect(() => { setRelearnStepsDraft(fc.relearningSteps); }, [fc.relearningSteps]);
  useEffect(() => { setMaxIntervalDraft(String(fc.maxIntervalDays)); }, [fc.maxIntervalDays]);
  const commitLearnSteps = () => {
    const clean = learnStepsDraft.trim();
    if (!clean) {
      setLearnStepsDraft(fc.learningSteps);
      return;
    }
    setFc({ learningSteps: clean });
  };
  const commitRelearnSteps = () => {
    const clean = relearnStepsDraft.trim();
    if (!clean) {
      setRelearnStepsDraft(fc.relearningSteps);
      return;
    }
    setFc({ relearningSteps: clean });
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

  const exportBackup = async () => {
    const currentData = useStore.getState().data;
    if (await bridge.exportBackup(JSON.stringify(currentData, null, 2))) notify('Backup completo exportado.');
  };
  const importBackup = async () => {
    const json = await bridge.importBackup();
    if (!json) return;
    try {
      const d = JSON.parse(json);
      if (!d || typeof d !== 'object' || !Array.isArray(d.subjects)) throw new Error();
      const merged = { ...emptyData(), ...d, settings: { ...defaultSettings, ...(d.settings || {}) } };
      if (await ask('Restaurar este backup?', { text: 'Os dados atuais serão substituídos pelos do arquivo.', action: 'Restaurar backup' })) {
        replaceData(merged);
        useWeb.getState().reloadFromStorage();
        useNews.getState().reloadFromStorage();
        notify('Backup restaurado.');
      }
    } catch { notify('Esse arquivo não é um backup do Vértice.'); }
  };

  const subtitle =
    tab === 'atalhos'
      ? 'Atalhos de teclado do app e ações rápidas configuráveis.'
      : tab === 'flashcards'
        ? 'Revisão espaçada FSRS-5, estilo dos cartões e cores por formatação.'
        : 'Preferências salvas neste computador.';

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Ajustes</h1><p>{subtitle}</p></div>
        <div className="actions">
          <div className="seg" role="tablist" aria-label="Seções dos ajustes">
            <button role="tab" aria-pressed={tab === 'geral'} aria-selected={tab === 'geral'} onClick={() => setSettingsTab('geral')}>Preferências</button>
            <button role="tab" aria-pressed={tab === 'flashcards'} aria-selected={tab === 'flashcards'} onClick={() => setSettingsTab('flashcards')}>Flashcards / Anki</button>
            <button role="tab" aria-pressed={tab === 'atalhos'} aria-selected={tab === 'atalhos'} onClick={() => setSettingsTab('atalhos')}>Atalhos</button>
          </div>
        </div>
      </div>
      {tab === 'atalhos' ? <Shortcuts embedded /> : tab === 'flashcards' ? (
      <div className="settings">
        <section className="set-group">
          <h2 className="sec">Aparência dos cartões</h2>
          <p>Visual do revisor e cores automáticas aplicadas conforme a formatação do texto.</p>
          <div className="set-row">
            <div>
              <div className="t">Estilo do cartão</div>
              <div className="d">Papel claro com cabeçalho azul-marinho para leitura confortável, ou padrão do tema atual.</div>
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
              <div className="d">Aplica cores automaticamente {formatKbText} nos cards.</div>
            </div>
            <div className="c"><Toggle label="Cores por formatação" on={fc.semanticColors} onChange={(v) => setFc({ semanticColors: v })} /></div>
          </div>
          {fc.semanticColors && (
            <>
              <div className="set-row">
                <div><div className="t">Negrito{boldKb ? ` (${boldKb})` : ''}</div><div className="d">Padrão: verde</div></div>
                <div className="c"><FormatColorPicker value={fc.boldColor} theme={fcIsPaper ? 'light' : theme} onChange={(v) => setFc({ boldColor: v })} /></div>
              </div>
              <div className="set-row">
                <div><div className="t">Itálico{italicKb ? ` (${italicKb})` : ''}</div><div className="d">Padrão: azul</div></div>
                <div className="c"><FormatColorPicker value={fc.italicColor} theme={fcIsPaper ? 'light' : theme} onChange={(v) => setFc({ italicColor: v })} /></div>
              </div>
              <div className="set-row">
                <div><div className="t">Sublinhado{underlineKb ? ` (${underlineKb})` : ''}</div><div className="d">Padrão: vermelho</div></div>
                <div className="c"><FormatColorPicker value={fc.underlineColor} theme={fcIsPaper ? 'light' : theme} onChange={(v) => setFc({ underlineColor: v })} /></div>
              </div>
              <div className={`fc-settings-preview${fcIsPaper ? ' paper' : ''}`} style={fcVars}>
                {fcIsPaper && (
                  <div className="fc-settings-preview-head">
                    <span>Direito Constitucional</span>
                    <span className="sep">·</span>
                    <span className="sub">Direitos Fundamentais</span>
                  </div>
                )}
                <div className="fc-settings-preview-body fc-rich">
                  Prévia no cartão: <b>regra principal</b>, <i>termo técnico</i> e <u>exceção ou pegadinha</u>.
                </div>
              </div>
            </>
          )}
        </section>

        <section className="set-group">
          <h2 className="sec">Revisão espaçada (FSRS-5)</h2>
          <p>Mesmo algoritmo moderno do Anki. Você também pode personalizar limites por baralho pelo menu de três pontos.</p>
          <div className="set-row">
            <div><div className="t">Novos cards por dia</div><div className="d">Limite diário de cartões inéditos inseridos na fila.</div></div>
            <div className="c"><Stepper value={fc.dailyNewLimit} min={0} max={200} step={5} onChange={(v) => setFc({ dailyNewLimit: v })} /></div>
          </div>
          <div className="set-row">
            <div><div className="t">Limite diário de revisões</div><div className="d">Máximo de revisões vencidas exibidas por dia.</div></div>
            <div className="c"><Stepper value={fc.dailyReviewLimit} min={20} max={1000} step={20} onChange={(v) => setFc({ dailyReviewLimit: v })} /></div>
          </div>
          <div className="set-row">
            <div><div className="t">Retenção alvo (FSRS)</div><div className="d">Padrão do Anki: 90%. Valores maiores aumentam a frequência das revisões.</div></div>
            <div className="c"><Stepper value={Math.round(fc.desiredRetention * 100)} min={80} max={97} step={1} fmt={(v) => `${v}%`} onChange={(v) => setFc({ desiredRetention: Number((v / 100).toFixed(2)) })} /></div>
          </div>
          <div className="set-row">
            <div><div className="t">Intervalo máximo (dias)</div><div className="d">Limite máximo de dias para agendar uma revisão (padrão do Anki: 36500). Ex.: 60, 90 ou 180.</div></div>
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
                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                placeholder="36500"
              />
            </div>
          </div>
          <div className="set-row">
            <div><div className="t">Passos de aprendizagem</div><div className="d">Intervalos em minutos antes de graduar um card novo (ex.: 1 10).</div></div>
            <div className="c">
              <input
                className="field"
                style={{ width: 120 }}
                value={learnStepsDraft}
                onChange={(e) => setLearnStepsDraft(e.target.value)}
                onBlur={commitLearnSteps}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                placeholder="1 10"
              />
            </div>
          </div>
          <div className="set-row">
            <div><div className="t">Passos de reaprendizagem</div><div className="d">Intervalos em minutos quando você erra um card já em revisão (ex.: 10).</div></div>
            <div className="c">
              <input
                className="field"
                style={{ width: 120 }}
                value={relearnStepsDraft}
                onChange={(e) => setRelearnStepsDraft(e.target.value)}
                onBlur={commitRelearnSteps}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                placeholder="10"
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
          <div className="set-row"><div><div className="t">Cronômetro flutuante ao sair do app</div><div className="d">Mostra o cronômetro no canto da tela enquanto ele estiver contando e você usar outro programa.</div></div><div className="c"><Toggle label="Cronômetro flutuante" on={s.floatingTimer !== false} onChange={(v) => set({ floatingTimer: v })} /></div></div>
        </section>

        <section className="set-group">
          <h2 className="sec">Navegador</h2>
          <p>Sites abertos dentro do Vértice guardam login e cookies separados do seu navegador.</p>
          <div className="set-row"><div><div className="t">Sair de todos os sites</div><div className="d">Apaga logins, cookies e cache do navegador do Vértice.</div></div><div className="c"><button className="btn" disabled={!bridge.native} onClick={async () => { if (await ask('Sair de todos os sites?', { text: 'Você vai precisar entrar de novo no TEC e nos outros sites.', action: 'Sair dos sites' })) { await bridge.clearWebData(); notify('Logins dos sites apagados.'); } }}>Sair dos sites</button></div></div>
        </section>

        <UpdatesSection />

        <section className="set-group">
          <h2 className="sec">Dados</h2>
          <p>Tudo fica salvo neste computador. O backup exporta um arquivo .zip com seus dados, preferências locais (abas, rascunhos, zoom) e imagens dos resumos.</p>
          <div className="set-row"><div><div className="t">Backup</div><div className="d">Matérias, arquivos, flashcards, questões, resumos (com imagens), redações, tarefas, atalhos de teclado, preferências e histórico de estudo.</div></div><div className="c"><button className="btn" onClick={exportBackup}><Download />Exportar</button><button className="btn" onClick={importBackup}><Upload />Importar</button></div></div>
          {bridge.native && <div className="set-row"><div><div className="t">Pasta dos dados</div></div><div className="c"><button className="btn" onClick={() => bridge.openDataFolder()}><FolderOpen />Abrir pasta</button></div></div>}
          <div className="set-row"><div><div className="t">Dados de exemplo</div><div className="d">Substitui tudo por um edital fictício para explorar.</div></div><div className="c"><button className="btn" onClick={async () => { if (await ask('Carregar dados de exemplo?', { text: 'Suas matérias, arquivos, flashcards, questões, resumos, redações, tarefas e histórico serão substituídos. Exporte um backup antes se quiser guardar.', action: 'Carregar exemplo' })) loadDemo(); }}>Carregar exemplo</button></div></div>
          <div className="set-row"><div><div className="t">Apagar tudo</div><div className="d">Remove matérias, arquivos, flashcards, questões, resumos, redações, tarefas, abas, preferências e histórico.</div></div><div className="c"><button className="btn danger" onClick={async () => { if (await ask('Apagar todos os dados?', { text: 'Matérias, arquivos, flashcards, questões, resumos, redações, tarefas, abas e histórico serão removidos deste computador. Não dá para desfazer.', action: 'Apagar dados', danger: true })) { const cur = useStore.getState().data; for (const pdf of cur.pdfs || []) { if (pdf.path) bridge.pdfNotesSet(pdf.path, []).catch(() => {}); } for (const sum of cur.summaries || []) { bridge.summaryDeleteAssets(sum.id).catch(() => {}); } for (const tr of cur.trash || []) { if (tr.kind === 'pdf' && tr.doc.path) bridge.pdfNotesSet(tr.doc.path, []).catch(() => {}); if (tr.kind === 'summary') bridge.summaryDeleteAssets(tr.summary.id).catch(() => {}); } clearAllLocalPrefs(); useWeb.getState().reset(); useNews.getState().reset(); replaceData({ version: 1, subjects: [], tasks: [], sessions: [], stations: [], hiddenStations: [], lastAudio: undefined, pdfs: [], openPdfIds: [], editalPdfId: undefined, playlists: [], essays: [], essayThemes: [], questions: [], summaries: [], flashcards: [], flashcardLogs: [], videos: [], lastStudied: undefined, trash: [], settings: s, seeded: true, welcomed: true }); notify('Todos os dados foram apagados.'); } }}>Apagar dados</button></div></div>
        </section>
        <p className="faint" style={{ fontSize: 12 }}>Rádios: Venice Classic, France Musique, FIP Jazz, YourClassical, FluxFM, REYFM, Hunter.FM, MGT Gospel, Teomidia e Radio Swiss. Personalize ou adicione atalhos de teclado na aba Atalhos.</p>
      </div>
      )}
    </div>
  );
}

function FormatColorPicker({
  value,
  theme,
  onChange,
}: {
  value: FlashcardFormatColor;
  theme: 'dark' | 'light';
  onChange: (c: FlashcardFormatColor) => void;
}) {
  return (
    <div className="fc-color-picker-row" role="group">
      {FORMAT_COLORS.map((c) => {
        const hex = formatColorHex(c.id, theme);
        return (
          <button
            key={c.id}
            type="button"
            className="fc-swatch-btn"
            aria-pressed={value === c.id}
            onClick={() => onChange(c.id)}
            title={c.label}
          >
            <span
              className="fc-swatch-dot"
              style={{
                background: c.id === 'default' ? 'var(--text-2)' : hex,
              }}
            />
            <span>{c.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function UpdatesSection() {
  const u = useUpdate((x) => x.s);
  const releaseUrl = u?.releaseUrl || 'https://github.com/PedroBomba01/vertice/releases/latest';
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
