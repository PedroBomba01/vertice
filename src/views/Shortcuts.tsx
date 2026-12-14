import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Keyboard, Plus, RotateCcw, Search, X } from 'lucide-react';
import { useStore } from '../lib/store';
import { ask } from '../lib/confirm';
import { Modal } from '../components/ui';
import {
  KEYBINDING_CATEGORY_LABELS,
  KEYBINDING_CATEGORY_ORDER,
  KEYBINDING_DEF_MAP,
  KEYBINDING_DEFS,
  findKeybindingConflicts,
  formatBinding,
  formatBindingParts,
  keyboardEventToBinding,
  resolveKeybindings,
  type KeybindingCategory,
  type KeybindingDef,
} from '../lib/keybindings';

type FilterMode = 'all' | 'assigned' | 'unassigned';

function fold(s: string) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function KeyCaps({ combo }: { combo: string }) {
  const parts = formatBindingParts(combo);
  return (
    <span className="kb-caps">
      {parts.map((p, i) => (
        <span key={`${p}-${i}`} className="kb-cap-unit">
          {i > 0 && <span className="kb-plus">+</span>}
          <kbd className="kb-cap">{p}</kbd>
        </span>
      ))}
    </span>
  );
}

export default function Shortcuts({ embedded = false }: { embedded?: boolean }) {
  const overrides = useStore((s) => s.data.settings.keybindings);
  const { updateKeybinding, resetKeybinding, resetAllKeybindings, notify } = useStore.getState();

  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [capturingId, setCapturingId] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    actionId: string;
    combo: string;
    conflicts: KeybindingDef[];
  } | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const resolved = useMemo(() => resolveKeybindings(overrides), [overrides]);
  const customizedCount = useMemo(
    () => (overrides ? Object.keys(overrides).filter((id) => KEYBINDING_DEF_MAP.has(id)).length : 0),
    [overrides],
  );
  const unassignedCount = useMemo(
    () => KEYBINDING_DEFS.filter((d) => !resolved[d.id]).length,
    [resolved],
  );
  const assignedCount = KEYBINDING_DEFS.length - unassignedCount;

  const commitBinding = (actionId: string, combo: string, replaceConflicts = false) => {
    const conflicts = findKeybindingConflicts(actionId, combo, overrides);
    if (conflicts.length > 0 && !replaceConflicts) {
      setPendingConflict({ actionId, combo, conflicts });
      setCapturingId(null);
      return;
    }
    if (replaceConflicts) {
      for (const c of conflicts) {
        updateKeybinding(c.id, null);
      }
    }
    updateKeybinding(actionId, combo);
    setPendingConflict(null);
    setCapturingId(null);
    notify(`Atalho definido: ${formatBinding(combo)}`);
  };

  // Captura global de teclado enquanto uma linha está gravando
  useEffect(() => {
    if (!capturingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        setCapturingId(null);
        return;
      }
      const combo = keyboardEventToBinding(e);
      if (!combo) return;
      commitBinding(capturingId, combo, false);
    };
    const onBlur = () => setCapturingId(null);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [capturingId, overrides]);

  const filteredByCategory = useMemo(() => {
    const q = fold(query.trim());
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const groups: { category: KeybindingCategory; label: string; items: KeybindingDef[] }[] = [];

    for (const cat of KEYBINDING_CATEGORY_ORDER) {
      const catLabel = KEYBINDING_CATEGORY_LABELS[cat];
      const items = KEYBINDING_DEFS.filter((def) => {
        if (def.category !== cat) return false;
        const active = resolved[def.id];
        if (filterMode === 'assigned' && !active) return false;
        if (filterMode === 'unassigned' && active) return false;
        if (!tokens.length) return true;
        const hay = fold(`${def.label} ${def.description || ''} ${catLabel} ${active ? formatBinding(active) : 'sem atalho'}`);
        return tokens.every((t) => hay.includes(t));
      });
      if (items.length > 0) {
        groups.push({ category: cat, label: catLabel, items });
      }
    }
    return groups;
  }, [query, filterMode, resolved]);

  const handleResetAll = async () => {
    if (!customizedCount) return;
    const ok = await ask('Restaurar todos os atalhos padrão?', {
      text: 'Todas as personalizações e atalhos adicionados voltarão à configuração inicial do Vértice.',
      action: 'Restaurar padrões',
    });
    if (!ok) return;
    setCapturingId(null);
    setPendingConflict(null);
    resetAllKeybindings();
    notify('Atalhos restaurados para o padrão.');
  };

  return (
    <div className={embedded ? 'kb-settings' : 'page kb-settings'}>
      {!embedded && (
        <div className="page-head">
          <div>
            <h1>Atalhos de teclado</h1>
            <p>Edite qualquer atalho existente ou crie atalhos para outras funcionalidades do app.</p>
          </div>
        </div>
      )}

      <div className="kb-toolbar">
        <div className="kb-search">
          <Search size={14} />
          <input
            className="field"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar ação ou tecla (ex.: Ctrl+K, cronômetro, zoom…)"
            aria-label="Buscar atalho"
          />
          {query && (
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => setQuery('')}
              aria-label="Limpar busca"
              title="Limpar busca"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="seg kb-filter-seg" role="tablist" aria-label="Filtrar atalhos">
          <button
            type="button"
            role="tab"
            aria-pressed={filterMode === 'all'}
            aria-selected={filterMode === 'all'}
            onClick={() => setFilterMode('all')}
          >
            Todos ({KEYBINDING_DEFS.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-pressed={filterMode === 'assigned'}
            aria-selected={filterMode === 'assigned'}
            onClick={() => setFilterMode('assigned')}
          >
            Com atalho ({assignedCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-pressed={filterMode === 'unassigned'}
            aria-selected={filterMode === 'unassigned'}
            onClick={() => setFilterMode('unassigned')}
          >
            Sem atalho ({unassignedCount})
          </button>
        </div>

        <div className="kb-toolbar-acts">
          {customizedCount > 0 && (
            <button
              type="button"
              className="btn"
              onClick={handleResetAll}
              title="Voltar todos os atalhos para o padrão original"
            >
              <RotateCcw size={14} />Restaurar padrões
            </button>
          )}
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              setCapturingId(null);
              setPendingConflict(null);
              setAddModalOpen(true);
            }}
          >
            <Plus size={14} />Adicionar atalho
          </button>
        </div>
      </div>

      <p className="kb-tip">
        Clique em qualquer atalho para gravar uma nova combinação de teclas, ou adicione atalhos em funcionalidades sem tecla definida. Pressione <b>Esc</b> para cancelar a gravação.
      </p>

      {filteredByCategory.length === 0 ? (
        <div className="kb-empty">
          <Keyboard size={20} />
          <p>Nenhuma funcionalidade encontrada para “{query}”.</p>
        </div>
      ) : (
        <div className="kb-groups">
          {filteredByCategory.map((group) => (
            <section key={group.category} className="set-group kb-group">
              <div className="kb-group-head">
                <h2 className="sec">{group.label}</h2>
                <span className="kb-group-count num">
                  {group.items.filter((i) => Boolean(resolved[i.id])).length}/{group.items.length} ativos
                </span>
              </div>
              <div className="kb-list">
                {group.items.map((def) => {
                  const active = resolved[def.id];
                  const isCapturing = capturingId === def.id;
                  const isCustom = Boolean(overrides && Object.prototype.hasOwnProperty.call(overrides, def.id));
                  const conflictForRow = pendingConflict?.actionId === def.id ? pendingConflict : null;

                  return (
                    <div
                      key={def.id}
                      className={`kb-row${isCapturing ? ' recording' : ''}${!active ? ' unassigned' : ''}`}
                    >
                      <div className="kb-info">
                        <div className="kb-title-line">
                          <span className="kb-label">{def.label}</span>
                          {isCustom && <span className="kb-badge custom">Editado</span>}
                          {!active && !isCustom && <span className="kb-badge empty">Sem atalho</span>}
                        </div>
                        {def.description && <div className="kb-desc">{def.description}</div>}
                        {conflictForRow && (
                          <div className="kb-conflict-box" role="alert">
                            <AlertTriangle size={14} />
                            <span>
                              <b>{formatBinding(conflictForRow.combo)}</b> já está em uso em{' '}
                              {conflictForRow.conflicts.map((c) => `“${c.label}”`).join(', ')}.
                            </span>
                            <div className="kb-conflict-acts">
                              <button
                                type="button"
                                className="btn sm primary"
                                onClick={() => commitBinding(def.id, conflictForRow.combo, true)}
                              >
                                Substituir
                              </button>
                              <button
                                type="button"
                                className="btn sm ghost"
                                onClick={() => setPendingConflict(null)}
                              >
                                Cancelar
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="kb-ctrl">
                        {isCapturing ? (
                          <div className="kb-recording-box">
                            <span className="kb-rec-dot" aria-hidden="true" />
                            <span>Pressione as teclas…</span>
                            <button
                              type="button"
                              className="icon-btn sm"
                              onClick={() => setCapturingId(null)}
                              aria-label="Cancelar gravação"
                              title="Cancelar (Esc)"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={`kb-trigger${active ? '' : ' empty'}`}
                              onClick={() => {
                                setPendingConflict(null);
                                setCapturingId(def.id);
                              }}
                              title={active ? `Alterar atalho (${formatBinding(active)})` : 'Definir atalho de teclado'}
                            >
                              {active ? <KeyCaps combo={active} /> : <span>+ Definir</span>}
                            </button>

                            {active && (
                              <button
                                type="button"
                                className="icon-btn sm kb-act-btn"
                                onClick={() => {
                                  setPendingConflict(null);
                                  updateKeybinding(def.id, null);
                                  notify('Atalho removido.');
                                }}
                                aria-label="Remover atalho"
                                title="Remover atalho"
                              >
                                <X size={13} />
                              </button>
                            )}

                            {isCustom && (
                              <button
                                type="button"
                                className="icon-btn sm kb-act-btn"
                                onClick={() => {
                                  setPendingConflict(null);
                                  resetKeybinding(def.id);
                                  notify(
                                    def.defaultKeys
                                      ? `Atalho restaurado: ${formatBinding(def.defaultKeys)}`
                                      : 'Atalho restaurado para sem tecla.',
                                  );
                                }}
                                aria-label="Restaurar atalho padrão"
                                title={
                                  def.defaultKeys
                                    ? `Restaurar padrão (${formatBinding(def.defaultKeys)})`
                                    : 'Voltar para sem atalho'
                                }
                              >
                                <RotateCcw size={13} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {addModalOpen && (
        <AddShortcutModal
          overrides={overrides}
          onAssign={(actionId, combo, replaceConflicts) => {
            commitBinding(actionId, combo, replaceConflicts);
          }}
          onClose={() => setAddModalOpen(false)}
        />
      )}
    </div>
  );
}

function AddShortcutModal({
  overrides,
  onAssign,
  onClose,
}: {
  overrides?: Record<string, string | null>;
  onAssign: (actionId: string, combo: string, replaceConflicts: boolean) => void;
  onClose: () => void;
}) {
  const resolved = useMemo(() => resolveKeybindings(overrides), [overrides]);
  const [search, setSearch] = useState('');
  // Prioriza funcionalidades atualmente sem atalho, mantendo todas acessíveis
  const available = useMemo(() => {
    const q = fold(search.trim());
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const list = KEYBINDING_DEFS.filter((def) => {
      if (!tokens.length) return true;
      const cat = KEYBINDING_CATEGORY_LABELS[def.category];
      const hay = fold(`${def.label} ${def.description || ''} ${cat}`);
      return tokens.every((t) => hay.includes(t));
    });
    return [...list].sort((a, b) => {
      const aEmpty = resolved[a.id] ? 1 : 0;
      const bEmpty = resolved[b.id] ? 1 : 0;
      return aEmpty - bEmpty;
    });
  }, [search, resolved]);

  const [selectedId, setSelectedId] = useState<string>(() => {
    const firstEmpty = KEYBINDING_DEFS.find((d) => !resolved[d.id]);
    return firstEmpty?.id || KEYBINDING_DEFS[0].id;
  });
  const [combo, setCombo] = useState<string | null>(null);
  const captureRef = useRef<HTMLButtonElement>(null);
  const [recording, setRecording] = useState(false);

  const selectedDef = KEYBINDING_DEFS.find((d) => d.id === selectedId) || null;
  const conflicts = useMemo(
    () => (combo && selectedId ? findKeybindingConflicts(selectedId, combo, overrides) : []),
    [combo, selectedId, overrides],
  );

  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        setRecording(false);
        return;
      }
      const next = keyboardEventToBinding(e);
      if (!next) return;
      setCombo(next);
      setRecording(false);
    };
    const onBlur = () => setRecording(false);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [recording]);

  return (
    <Modal
      title="Adicionar atalho de teclado"
      onClose={onClose}
      footer={(close) => (
        <>
          <button type="button" className="btn ghost" onClick={close}>Cancelar</button>
          <button
            type="button"
            className="btn primary"
            disabled={!selectedDef || !combo}
            onClick={() => {
              if (!selectedDef || !combo) return;
              onAssign(selectedDef.id, combo, conflicts.length > 0);
              close();
            }}
          >
            {conflicts.length > 0 ? 'Substituir e salvar' : 'Salvar atalho'}
          </button>
        </>
      )}
    >
      <div className="kb-modal-field">
        <label className="label">1. Escolha a funcionalidade</label>
        <div className="kb-modal-search">
          <Search size={13} />
          <input
            className="field"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar funcionalidades disponíveis…"
            autoFocus
          />
        </div>
        <div className="kb-modal-list" role="listbox" aria-label="Funcionalidades">
          {available.length === 0 ? (
            <div className="kb-modal-empty">Nenhuma funcionalidade encontrada.</div>
          ) : (
            available.map((def) => {
              const cur = resolved[def.id];
              const isSelected = def.id === selectedId;
              return (
                <button
                  key={def.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`kb-modal-item${isSelected ? ' on' : ''}`}
                  onClick={() => {
                    setSelectedId(def.id);
                    setCombo(null);
                    setRecording(true);
                    captureRef.current?.focus();
                  }}
                >
                  <div className="kb-modal-item-text">
                    <b>{def.label}</b>
                    <span>{KEYBINDING_CATEGORY_LABELS[def.category]}</span>
                  </div>
                  <div className="kb-modal-item-right">
                    {cur ? <KeyCaps combo={cur} /> : <span className="kb-badge empty">Sem atalho</span>}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      <div className="kb-modal-field">
        <label className="label">2. Pressione as teclas do novo atalho</label>
        <button
          ref={captureRef}
          type="button"
          className={`kb-capture-pad${recording ? ' recording' : ''}`}
          onClick={() => setRecording(true)}
        >
          {recording ? (
            <>
              <span className="kb-rec-dot" aria-hidden="true" />
              <span>Aguardando combinação de teclas… (Esc cancela)</span>
            </>
          ) : combo ? (
            <KeyCaps combo={combo} />
          ) : (
            <span className="faint">Clique aqui e pressione as teclas desejadas</span>
          )}
        </button>

        {conflicts.length > 0 && combo && (
          <div className="kb-conflict-inline">
            <AlertTriangle size={14} />
            <span>
              <b>{formatBinding(combo)}</b> já está atribuído a{' '}
              {conflicts.map((c) => `“${c.label}”`).join(', ')}. Ao salvar, o atalho anterior será substituído.
            </span>
          </div>
        )}

        {selectedDef?.forwardInWebview && combo && !/^(Ctrl|Alt)\+|^(F[1-9]|F1[0-2])$/.test(combo) && (
          <p className="hint">
            Dica: sem Ctrl, Alt ou F1–F12, este atalho não dispara enquanto você digita em campos de texto ou dentro de sites no navegador.
          </p>
        )}
      </div>
    </Modal>
  );
}
