import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ArrowUpDown, Check, Copy, Crop, Download, Eraser, ImagePlus, Layers, Sparkles, Upload } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge, type AiGeneratedFlashcard } from '../lib/bridge';
import { useFlashcardDraft, type FlashcardDraft } from '../lib/flashcardDraft';
import { compressImageBlobToDataUrl, startScreenSnip } from '../lib/snip';
import type { Flashcard, FlashcardKind } from '../lib/types';
import {
  extractClozeIndices,
  flashcardColorVars,
  flashcardImageHtml,
  hasFlashcardContent,
  renderClozeHtml,
  resolveFlashcardSettings,
  sanitizeFlashcardHtml,
  stripHtmlToText,
} from '../lib/fsrs';
import {
  buildAnkiSemanticCss,
  exportFlashcardsToAnkiTxt,
  exportFlashcardsToJson,
  normalizeDeckMatchKey,
  parseAnkiImport,
  triggerFileDownload,
  type ParsedAnkiImport,
} from '../lib/ankiTransfer';
import { isZipBuffer, parseApkgFile } from '../lib/apkg';
import { Check as CheckBox, Collapse, Modal } from './ui';

// =============================================================================
// Editor Rico contentEditable com formatação semântica (Ctrl+B/I/U + Cloze)
// =============================================================================

function RichTextField({
  label,
  value,
  onChange,
  placeholder,
  allowCloze = false,
  compact = false,
  autoFocus = false,
  onCtrlEnter,
  onRequestSnip,
}: {
  label: string;
  value: string;
  onChange: (html: string) => void;
  placeholder: string;
  allowCloze?: boolean;
  compact?: boolean;
  autoFocus?: boolean;
  onCtrlEnter?: () => void;
  onRequestSnip?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastHtmlRef = useRef<string>(value);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value !== lastHtmlRef.current) {
      el.innerHTML = sanitizeFlashcardHtml(value);
      lastHtmlRef.current = value;
    }
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = sanitizeFlashcardHtml(value);
    lastHtmlRef.current = value;
    if (autoFocus) {
      setTimeout(() => {
        el.focus();
      }, 30);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sync = () => {
    const el = ref.current;
    if (!el) return;
    const raw = el.innerHTML;
    const clean = hasFlashcardContent(raw) ? sanitizeFlashcardHtml(raw) : '';
    lastHtmlRef.current = clean;
    onChange(clean);
  };

  const insertImageDataUrl = (dataUrl: string) => {
    const el = ref.current;
    const html = flashcardImageHtml(dataUrl, 'Imagem');
    if (!el || !html) return;
    el.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      document.execCommand('insertHTML', false, html);
    } else {
      el.innerHTML = `${el.innerHTML}${el.innerHTML ? '<br>' : ''}${html}`;
    }
    sync();
  };

  const applyCmd = (cmd: 'bold' | 'italic' | 'underline' | 'removeFormat') => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    document.execCommand(cmd, false);
    sync();
  };

  const wrapCloze = (sameIndex = false) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;

    const existing = extractClozeIndices(el.innerHTML);
    const nextIdx = sameIndex && existing.length ? existing[existing.length - 1] : (existing.length ? Math.max(...existing) + 1 : 1);

    const frag = range.extractContents();
    const tmp = document.createElement('div');
    tmp.appendChild(frag);
    const selectedHtml = tmp.innerHTML.trim() || 'trecho';
    const wrapped = `{{c${nextIdx}::${selectedHtml}}}`;
    document.execCommand('insertHTML', false, wrapped);
    sync();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      onCtrlEnter?.();
      return;
    }
    if (mod && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        applyCmd('bold');
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        applyCmd('italic');
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        applyCmd('underline');
        return;
      }
    }
    if (allowCloze && mod && e.shiftKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      wrapCloze(e.altKey);
    }
  };

  return (
    <div className="fc-field-wrap">
      <div className="fc-field-head">
        <label>{label}</label>
        <div className="fc-fmt-bar" role="toolbar" aria-label={`Formatação de ${label}`}>
          <button
            type="button"
            className="fc-fmt-btn bold"
            onMouseDown={(e) => { e.preventDefault(); applyCmd('bold'); }}
            title="Negrito (Ctrl+B)"
          >
            B
          </button>
          <button
            type="button"
            className="fc-fmt-btn italic"
            onMouseDown={(e) => { e.preventDefault(); applyCmd('italic'); }}
            title="Itálico (Ctrl+I)"
          >
            I
          </button>
          <button
            type="button"
            className="fc-fmt-btn underline"
            onMouseDown={(e) => { e.preventDefault(); applyCmd('underline'); }}
            title="Sublinhado (Ctrl+U)"
          >
            U
          </button>
          {allowCloze && (
            <button
              type="button"
              className="fc-fmt-btn cloze"
              onMouseDown={(e) => { e.preventDefault(); wrapCloze(e.altKey); }}
              title="Criar omissão Cloze com o texto selecionado (Ctrl+Shift+C)"
            >
              […] Cloze
            </button>
          )}
          {onRequestSnip && (
            <button
              type="button"
              className="fc-fmt-btn"
              onMouseDown={(e) => { e.preventDefault(); onRequestSnip(); }}
              title="Tirar print de uma área da tela e inserir neste campo"
            >
              <Crop size={12} />Print
            </button>
          )}
          <button
            type="button"
            className="fc-fmt-btn"
            onMouseDown={(e) => { e.preventDefault(); fileInputRef.current?.click(); }}
            title="Inserir imagem do computador (ou cole com Ctrl+V)"
          >
            <ImagePlus size={12} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              const dataUrl = await compressImageBlobToDataUrl(file);
              if (dataUrl) insertImageDataUrl(dataUrl);
            }}
          />
          <button
            type="button"
            className="fc-fmt-btn"
            onMouseDown={(e) => { e.preventDefault(); applyCmd('removeFormat'); }}
            title="Limpar formatação"
          >
            <Eraser size={12} />
          </button>
        </div>
      </div>
      <div
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        className={`fc-rich fc-rich-input${compact ? ' compact' : ''}`}
        data-placeholder={placeholder}
        onInput={sync}
        onBlur={sync}
        onKeyDown={onKeyDown}
        onPaste={async (e) => {
          const items = Array.from(e.clipboardData?.items || []);
          const imgItem = items.find((it) => it.type.startsWith('image/'));
          if (imgItem) {
            e.preventDefault();
            const blob = imgItem.getAsFile();
            if (!blob) return;
            const dataUrl = await compressImageBlobToDataUrl(blob);
            if (dataUrl) insertImageDataUrl(dataUrl);
            return;
          }
          e.preventDefault();
          const html = e.clipboardData.getData('text/html');
          const text = e.clipboardData.getData('text/plain');
          if (html && /<(b|strong|i|em|u)\b/i.test(html)) {
            document.execCommand('insertHTML', false, sanitizeFlashcardHtml(html));
          } else {
            document.execCommand('insertText', false, text);
          }
          sync();
        }}
      />
    </div>
  );
}

// =============================================================================
// Modal de Criação / Edição + Geração assistida por IA
// =============================================================================

export function FlashcardEditorModal({
  draft,
  onClose,
}: {
  draft: FlashcardDraft;
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const fcSettings = resolveFlashcardSettings(useStore((s) => s.data.settings.flashcards));
  const { addFlashcard, addFlashcardsBatch, updateFlashcard, notify } = useStore.getState();

  const editing = draft.editCard;
  const [kind, setKind] = useState<FlashcardKind>(editing?.kind ?? draft.kind ?? 'basic');
  const [front, setFront] = useState(editing?.front ?? draft.front ?? '');
  const [back, setBack] = useState(editing?.back ?? draft.back ?? '');
  const [extra, setExtra] = useState(editing?.extra ?? draft.extra ?? '');
  const [subjectId, setSubjectId] = useState(editing?.subjectId ?? draft.subjectId ?? '');
  const [topicId, setTopicId] = useState(editing?.topicId ?? draft.topicId ?? '');
  const [tagsText, setTagsText] = useState((editing?.tags ?? draft.tags ?? []).join(', '));
  const [keepOpen, setKeepOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [snipHidden, setSnipHidden] = useState(false);

  // Assistente de geração com IA
  const [aiOpen, setAiOpen] = useState(Boolean(!editing && draft.aiSourceText));
  const [aiText, setAiText] = useState(draft.aiSourceText || '');
  const [aiMode, setAiMode] = useState<'mixed' | 'basic' | 'cloze'>('mixed');
  const [aiCount, setAiCount] = useState(3);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuggestions, setAiSuggestions] = useState<(AiGeneratedFlashcard & { selected: boolean })[]>([]);

  const selectedSubject = useMemo(() => subjects.find((s) => s.id === subjectId), [subjects, subjectId]);
  const colorVars = useMemo(() => flashcardColorVars(fcSettings, theme) as CSSProperties, [fcSettings, theme]);
  const clozeIndices = useMemo(() => (kind === 'cloze' ? extractClozeIndices(front) : []), [kind, front]);

  const parsedTags = () =>
    tagsText
      .split(/[,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);

  const canSave = useMemo(() => {
    const hasFront = hasFlashcardContent(front);
    if (!hasFront) return false;
    if (kind === 'cloze') return clozeIndices.length > 0;
    return hasFlashcardContent(back);
  }, [front, back, kind, clozeIndices.length]);

  const snipIntoField = (target: 'front' | 'back' | 'extra') => {
    setSnipHidden(true);
    const labelMap = { front: 'a Frente', back: 'o Verso', extra: 'a Observação' };
    startScreenSnip({
      hint: `Arraste para recortar a imagem para ${labelMap[target]} do flashcard`,
      onCaptured: (dataUrl) => {
        const imgHtml = flashcardImageHtml(dataUrl, 'Print');
        if (imgHtml) {
          const append = (prev: string) => (prev.trim() ? `${prev}<br>${imgHtml}` : imgHtml);
          if (target === 'front') setFront(append);
          else if (target === 'back') setBack(append);
          else setExtra(append);
        }
        setSnipHidden(false);
      },
      onCancel: () => setSnipHidden(false),
    });
  };

  if (snipHidden) return null;

  const handleSave = (closeModal: () => void) => {
    if (!canSave) {
      notify(kind === 'cloze' ? 'Marque ao menos uma omissão com […] Cloze.' : 'Preencha a frente e o verso do flashcard.');
      return;
    }
    const tags = parsedTags();
    if (editing) {
      updateFlashcard(editing.id, {
        kind,
        front,
        back: kind === 'cloze' ? '' : back,
        extra: extra || undefined,
        subjectId: subjectId || undefined,
        topicId: topicId || undefined,
        tags,
      });
      notify('Flashcard atualizado.');
      closeModal();
      return;
    }

    const ids = addFlashcard({
      kind,
      front,
      back: kind === 'cloze' ? '' : back,
      extra: extra || undefined,
      subjectId: subjectId || undefined,
      topicId: topicId || undefined,
      tags,
      source: draft.source,
    });
    notify(ids.length > 1 ? `${ids.length} flashcards Cloze criados.` : 'Flashcard criado.');
    if (keepOpen) {
      setFront('');
      setBack('');
      setExtra('');
      setFormKey((k) => k + 1);
    } else {
      closeModal();
    }
  };

  const runAiGenerate = async () => {
    const clean = aiText.trim();
    if (!clean) {
      setAiError('Cole ou informe um trecho de estudo para gerar flashcards.');
      return;
    }
    setAiLoading(true);
    setAiError(null);
    const topicTitle = selectedSubject?.topics.find((t) => t.id === topicId)?.title;
    const res = await bridge.generateFlashcards({
      text: clean,
      subjectName: selectedSubject?.name,
      topicTitle,
      mode: aiMode,
      count: aiCount,
    });
    setAiLoading(false);
    if (!res.ok) {
      setAiError(res.error);
      return;
    }
    if (!res.cards.length) {
      setAiError('Nenhum card retornado. Tente enviar um trecho mais detalhado.');
      return;
    }
    setAiSuggestions(res.cards.map((c) => ({ ...c, selected: true })));
  };

  const saveSelectedAiCards = (closeModal: () => void) => {
    const chosen = aiSuggestions.filter((c) => c.selected);
    if (!chosen.length) {
      notify('Selecione pelo menos um flashcard para salvar.');
      return;
    }
    const tags = parsedTags();
    const ids = addFlashcardsBatch(
      chosen.map((c) => ({
        kind: c.kind,
        front: c.front,
        back: c.back,
        extra: c.extra,
        subjectId: subjectId || undefined,
        topicId: topicId || undefined,
        tags,
        source: draft.source,
      })),
    );
    notify(ids.length === 1 ? '1 flashcard salvo.' : `${ids.length} flashcards salvos.`);
    closeModal();
  };

  const selectedAiCount = aiSuggestions.filter((s) => s.selected).length;

  return (
    <Modal
      title={editing ? 'Editar flashcard' : 'Novo flashcard'}
      wide
      onClose={onClose}
      footer={(closeModal) => (
        <>
          {!editing && !aiSuggestions.length && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, marginRight: 'auto', fontSize: 12.5, color: 'var(--text-2)', cursor: 'pointer' }}>
              <CheckBox on={keepOpen} onChange={setKeepOpen} label="Criar outro em seguida" />
              <span>Criar outro em seguida</span>
            </label>
          )}
          <button type="button" className="btn ghost" onClick={closeModal}>Cancelar</button>
          {aiSuggestions.length > 0 ? (
            <button
              type="button"
              className="btn primary"
              disabled={selectedAiCount === 0}
              onClick={() => saveSelectedAiCards(closeModal)}
            >
              Salvar {selectedAiCount} {selectedAiCount === 1 ? 'flashcard' : 'flashcards'}
            </button>
          ) : (
            <button
              type="button"
              className="btn primary"
              disabled={!canSave}
              onClick={() => handleSave(closeModal)}
            >
              {editing ? 'Salvar alterações' : 'Salvar flashcard'}
            </button>
          )}
        </>
      )}
    >
      {(closeModal) => (
        <div className="fc-editor-form" style={colorVars}>
          <div className="fc-editor-toprow">
            <div className="seg" role="tablist" aria-label="Tipo do flashcard">
              <button
                type="button"
                role="tab"
                aria-pressed={kind === 'basic'}
                disabled={Boolean(editing && editing.kind === 'cloze')}
                onClick={() => setKind('basic')}
              >
                Básico (Frente / Verso)
              </button>
              <button
                type="button"
                role="tab"
                aria-pressed={kind === 'cloze'}
                disabled={Boolean(editing && editing.kind === 'basic')}
                onClick={() => setKind('cloze')}
              >
                Omissão (Cloze)
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {kind === 'basic' && (hasFlashcardContent(front) || hasFlashcardContent(back)) && (
                <button
                  type="button"
                  className="btn sm ghost"
                  onClick={() => {
                    const prevFront = front;
                    setFront(back);
                    setBack(prevFront);
                  }}
                  title="Inverter conteúdo entre Frente e Verso"
                >
                  <ArrowUpDown size={13} />Trocar frente ↔ verso
                </button>
              )}
              {!editing && (
                <button
                  type="button"
                  className={`btn sm${aiOpen ? ' primary' : ''}`}
                  onClick={() => setAiOpen((v) => !v)}
                >
                  <Sparkles size={13} />
                  {aiOpen ? 'Ocultar gerador IA' : 'Gerar com IA'}
                </button>
              )}
            </div>
          </div>

          {!editing && (
            <Collapse open={aiOpen}>
              <div className="fc-ai-panel">
                <div className="fc-field-head">
                  <label>Trecho de estudo para a IA transformar em flashcards</label>
                  <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>Você escolhe quais cards aprovar</span>
                </div>
                <textarea
                  className="field"
                  rows={3}
                  value={aiText}
                  onChange={(e) => setAiText(e.target.value)}
                  placeholder="Cole um artigo de lei, trecho de PDF, resumo ou explicação de questão…"
                />
                <div className="fc-ai-controls">
                  <select className="field" style={{ width: 'auto' }} value={aiMode} onChange={(e) => setAiMode(e.target.value as any)}>
                    <option value="mixed">Misto (Básico + Cloze)</option>
                    <option value="basic">Apenas Frente / Verso</option>
                    <option value="cloze">Apenas Omissão (Cloze)</option>
                  </select>
                  <select className="field" style={{ width: 'auto' }} value={aiCount} onChange={(e) => setAiCount(Number(e.target.value))}>
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>{n} {n === 1 ? 'card' : 'cards'}</option>
                    ))}
                  </select>
                  <button type="button" className="btn sm primary" disabled={aiLoading} onClick={runAiGenerate}>
                    <Sparkles size={13} />
                    {aiLoading ? 'Gerando…' : 'Sugerir flashcards'}
                  </button>
                  {aiSuggestions.length > 0 && (
                    <button type="button" className="btn sm ghost" onClick={() => setAiSuggestions([])}>
                      Voltar ao editor manual
                    </button>
                  )}
                </div>
                {aiError && <p style={{ margin: 0, fontSize: 12.5, color: 'var(--red)' }}>{aiError}</p>}
                {aiSuggestions.length > 0 && (
                  <div className="fc-ai-list">
                    {aiSuggestions.map((item, idx) => (
                      <div key={idx} className={`fc-ai-item${item.selected ? '' : ' off'}`}>
                        <CheckBox
                          on={item.selected}
                          onChange={(on) => setAiSuggestions((prev) => prev.map((x, i) => (i === idx ? { ...x, selected: on } : x)))}
                          label={`Selecionar sugestão ${idx + 1}`}
                        />
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                          <div style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                            {item.kind === 'cloze' ? 'Omissão (Cloze)' : 'Básico'}
                          </div>
                          <div
                            className="fc-rich"
                            style={{ fontSize: 13.5 }}
                            dangerouslySetInnerHTML={{
                              __html: item.kind === 'cloze'
                                ? renderClozeHtml(item.front, extractClozeIndices(item.front)[0] || 1, true)
                                : sanitizeFlashcardHtml(item.front),
                            }}
                          />
                          {item.kind === 'basic' && item.back && (
                            <div
                              className="fc-rich"
                              style={{ fontSize: 13, color: 'var(--text-2)', paddingTop: 4, borderTop: '1px solid var(--line)' }}
                              dangerouslySetInnerHTML={{ __html: sanitizeFlashcardHtml(item.back) }}
                            />
                          )}
                          {item.extra && (
                            <div
                              className="fc-rich"
                              style={{ fontSize: 12, color: 'var(--text-3)' }}
                              dangerouslySetInnerHTML={{ __html: sanitizeFlashcardHtml(item.extra) }}
                            />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Collapse>
          )}

          {aiSuggestions.length === 0 && (
            <div key={formKey} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <RichTextField
                label={kind === 'cloze' ? 'Texto com omissões' : 'Frente (pergunta)'}
                value={front}
                onChange={setFront}
                allowCloze={kind === 'cloze'}
                autoFocus={!aiOpen}
                onCtrlEnter={() => handleSave(closeModal)}
                onRequestSnip={() => snipIntoField('front')}
                placeholder={
                  kind === 'cloze'
                    ? 'Digite a frase, selecione a palavra-chave e clique em […] Cloze (ou Ctrl+Shift+C).'
                    : 'Pergunta objetiva, trecho ou print (use Print acima ou Ctrl+V)…'
                }
              />

              {kind === 'cloze' ? (
                <div className="fc-cloze-preview">
                  <div className="fc-cloze-preview-lbl">
                    {clozeIndices.length > 0
                      ? `Prévia da omissão c${clozeIndices[0]} (${clozeIndices.length} ${clozeIndices.length === 1 ? 'card será criado' : 'cards irmãos serão criados'})`
                      : 'Selecione um trecho acima e aperte Ctrl+Shift+C para criar a lacuna {{c1::...}}'}
                  </div>
                  {clozeIndices.length > 0 && (
                    <div
                      className="fc-rich"
                      dangerouslySetInnerHTML={{ __html: renderClozeHtml(front, clozeIndices[0], false) }}
                    />
                  )}
                </div>
              ) : (
                <RichTextField
                  label="Verso (resposta)"
                  value={back}
                  onChange={setBack}
                  onCtrlEnter={() => handleSave(closeModal)}
                  onRequestSnip={() => snipIntoField('back')}
                  placeholder="Resposta concisa, explicação ou print (Ctrl+V para colar imagem)."
                />
              )}

              <RichTextField
                label="Observação / bizu (opcional, aparece após revelar)"
                value={extra}
                onChange={setExtra}
                compact
                onCtrlEnter={() => handleSave(closeModal)}
                onRequestSnip={() => snipIntoField('extra')}
                placeholder="Súmula, artigo de lei, exceção ou dica rápida…"
              />
            </div>
          )}

          <div className="fc-meta-grid">
            <div className="fc-field-wrap">
              <div className="fc-field-head"><label>Matéria</label></div>
              <select
                className="field"
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setTopicId('');
                }}
              >
                <option value="">Sem matéria</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="fc-field-wrap">
              <div className="fc-field-head"><label>Assunto</label></div>
              <select
                className="field"
                value={topicId}
                disabled={!selectedSubject}
                onChange={(e) => setTopicId(e.target.value)}
              >
                <option value="">Geral da matéria</option>
                {(selectedSubject?.topics || []).map((t) => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="fc-field-wrap">
            <div className="fc-field-head">
              <label>Tags (opcional, separadas por vírgula)</label>
              {draft.source?.title && (
                <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                  Origem: {draft.source.title}{draft.source.page ? ` · p. ${draft.source.page}` : ''}
                </span>
              )}
            </div>
            <input
              className="field"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="Ex.: lei-seca, prazo, sumula"
            />
          </div>
        </div>
      )}
    </Modal>
  );
}

// Host global montado em App.tsx para capturar flashcards de qualquer tela
export function FlashcardDraftHost() {
  const draft = useFlashcardDraft((s) => s.draft);
  const close = useFlashcardDraft((s) => s.close);
  if (!draft) return null;
  return <FlashcardEditorModal draft={draft} onClose={close} />;
}

// =============================================================================
// Modal de Importação e Exportação (Anki .txt/.tsv/.csv e Vértice .json)
// =============================================================================

const CREATE_PREFIX = '__create__:';

export function AnkiTransferModal({
  cards,
  defaultSubjectId,
  defaultTopicId,
  initialTab = 'import',
  initialExportScope,
  onClose,
}: {
  cards: Flashcard[];
  defaultSubjectId?: string;
  defaultTopicId?: string;
  initialTab?: 'import' | 'export';
  initialExportScope?: string;
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const fcSettings = resolveFlashcardSettings(useStore((s) => s.data.settings.flashcards));
  const colorVars = useMemo(() => flashcardColorVars(fcSettings, theme) as CSSProperties, [fcSettings, theme]);
  const { addFlashcardsBatch, addSubject, notify } = useStore.getState();

  const [tab, setTab] = useState<'import' | 'export'>(initialTab);
  const [rawText, setRawText] = useState('');
  const [apkgParsed, setApkgParsed] = useState<ParsedAnkiImport | null>(null);
  const [apkgFileName, setApkgFileName] = useState<string | null>(null);
  const [apkgLoading, setApkgLoading] = useState(false);
  const [subjectId, setSubjectId] = useState(defaultSubjectId || '');
  const [topicId, setTopicId] = useState(defaultTopicId || '');
  const [deckMap, setDeckMap] = useState<Record<string, string>>({});
  const [exportScope, setExportScope] = useState(initialExportScope || defaultSubjectId || 'all');
  const [copiedCss, setCopiedCss] = useState(false);

  const selectedSubject = subjects.find((s) => s.id === subjectId);
  const textParsed = useMemo(() => parseAnkiImport(rawText), [rawText]);
  const parsed = apkgParsed ?? textParsed;
  const cssSnippet = useMemo(() => buildAnkiSemanticCss(fcSettings), [fcSettings]);

  // Mapeamento automático de subbaralhos do Anki para matérias do Vértice
  const autoDeckMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (!parsed.hasDeckColumn || !parsed.detectedDecks.length) return map;

    const subjectByNorm = new Map<string, string>();
    for (const s of subjects) {
      const key = normalizeDeckMatchKey(s.name);
      if (key && !subjectByNorm.has(key)) subjectByNorm.set(key, s.id);
    }

    for (const d of parsed.detectedDecks) {
      const targetKey = normalizeDeckMatchKey(d.suggestedSubject);
      const exact = targetKey ? subjectByNorm.get(targetKey) : undefined;
      if (exact) {
        map[d.deckPath] = exact;
        continue;
      }
      // Tentativa por inclusão parcial (ex.: "Direito Constitucional" vs "Dir. Constitucional" / "Noções de Direito Constitucional")
      const partial = targetKey
        ? subjects.find((s) => {
            const sk = normalizeDeckMatchKey(s.name);
            return sk && (sk.includes(targetKey) || targetKey.includes(sk));
          })
        : undefined;
      if (partial) {
        map[d.deckPath] = partial.id;
      } else {
        map[d.deckPath] = `${CREATE_PREFIX}${d.suggestedSubject}`;
      }
    }
    return map;
  }, [parsed.hasDeckColumn, parsed.detectedDecks, subjects]);

  const effectiveDeckMap = useMemo(
    () => ({ ...autoDeckMap, ...deckMap }),
    [autoDeckMap, deckMap],
  );

  const exportList = useMemo(() => {
    if (exportScope === 'all') return cards;
    if (exportScope === '_none') return cards.filter((c) => !c.subjectId);
    return cards.filter((c) => c.subjectId === exportScope);
  }, [cards, exportScope]);

  const pickImportFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.apkg,.colpkg,.txt,.tsv,.csv,.json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      setDeckMap({});
      const lower = f.name.toLowerCase();
      const buf = await f.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const isApkg = lower.endsWith('.apkg') || lower.endsWith('.colpkg') || isZipBuffer(bytes);

      if (isApkg) {
        setRawText('');
        setApkgFileName(f.name);
        setApkgLoading(true);
        setApkgParsed(null);
        try {
          const result = await parseApkgFile(bytes);
          setApkgParsed(result);
        } catch (err) {
          setApkgParsed({
            cards: [],
            format: 'apkg',
            detectedDecks: [],
            hasDeckColumn: false,
            skippedCount: 0,
            error: `Não foi possível ler o arquivo .apkg: ${err instanceof Error ? err.message : 'erro inesperado'}.`,
          });
        } finally {
          setApkgLoading(false);
        }
        return;
      }

      const content = new TextDecoder('utf-8').decode(bytes);
      setApkgParsed(null);
      setApkgFileName(null);
      setRawText(content);
    };
    input.click();
  };

  const handleImport = (closeModal: () => void) => {
    if (!parsed.cards.length) return;

    const usePerDeck = parsed.hasDeckColumn && parsed.detectedDecks.length > 0;
    const createdByName = new Map<string, string>();
    let createdSubjectsCount = 0;

    const resolveSubjectIdForDeck = (deckPath?: string): string | undefined => {
      if (!usePerDeck || !deckPath) return subjectId || undefined;
      const target = effectiveDeckMap[deckPath] ?? '';
      if (!target) return undefined;
      if (target.startsWith(CREATE_PREFIX)) {
        const name = target.slice(CREATE_PREFIX.length).trim();
        if (!name) return undefined;
        const norm = normalizeDeckMatchKey(name);
        const already = createdByName.get(norm);
        if (already) return already;
        const existingNow = useStore.getState().data.subjects.find((s) => normalizeDeckMatchKey(s.name) === norm);
        if (existingNow) {
          createdByName.set(norm, existingNow.id);
          return existingNow.id;
        }
        const newId = addSubject(name);
        createdByName.set(norm, newId);
        createdSubjectsCount++;
        return newId;
      }
      return target;
    };

    const currentSubjects = () => useStore.getState().data.subjects;
    const batch = parsed.cards.map((p) => {
      const sid = resolveSubjectIdForDeck(p.deckPath);
      let tid: string | undefined = usePerDeck ? undefined : (topicId || undefined);
      const topicCandidate = p.deckTopic || p.header;
      if (usePerDeck && sid && topicCandidate) {
        const subj = currentSubjects().find((s) => s.id === sid);
        const topicKey = normalizeDeckMatchKey(topicCandidate);
        const matchedTopic = subj?.topics.find((t) => normalizeDeckMatchKey(t.title) === topicKey);
        if (matchedTopic) tid = matchedTopic.id;
      }
      return {
        kind: p.kind,
        header: p.header,
        front: p.front,
        back: p.back,
        extra: p.extra,
        tags: p.tags,
        subjectId: sid,
        topicId: tid,
      };
    });

    const ids = addFlashcardsBatch(batch);
    const createdNote = createdSubjectsCount > 0
      ? ` e ${createdSubjectsCount} ${createdSubjectsCount === 1 ? 'matéria criada' : 'matérias criadas'}`
      : '';
    notify(`${ids.length} ${ids.length === 1 ? 'flashcard importado' : 'flashcards importados'}${createdNote}.`);
    closeModal();
  };

  const handleExportAnki = () => {
    if (!exportList.length) {
      notify('Nenhum flashcard neste filtro para exportar.');
      return;
    }
    const content = exportFlashcardsToAnkiTxt(exportList, subjects);
    triggerFileDownload('vertice-anki.txt', content, 'text/plain;charset=utf-8');
    notify(`${exportList.length} flashcards exportados para o Anki.`);
  };

  const handleExportJson = () => {
    if (!exportList.length) {
      notify('Nenhum flashcard neste filtro para exportar.');
      return;
    }
    const content = exportFlashcardsToJson(exportList);
    triggerFileDownload('vertice-flashcards.json', content, 'application/json;charset=utf-8');
    notify(`${exportList.length} flashcards exportados em JSON.`);
  };

  const copyCss = async () => {
    try {
      await navigator.clipboard.writeText(cssSnippet);
      setCopiedCss(true);
      setTimeout(() => setCopiedCss(false), 1800);
      notify('CSS de cores do Anki copiado.');
    } catch {
      notify('Não foi possível copiar o CSS.');
    }
  };

  const previewCards = useMemo(() => parsed.cards.slice(0, 3), [parsed.cards]);

  return (
    <Modal
      title="Importar e exportar flashcards"
      wide
      onClose={onClose}
      footer={(closeModal) => (
        <>
          <button type="button" className="btn ghost" onClick={closeModal}>Fechar</button>
          {tab === 'import' && (
            <button
              type="button"
              className="btn primary"
              disabled={parsed.cards.length === 0}
              onClick={() => handleImport(closeModal)}
            >
              <Upload size={14} />Importar {parsed.cards.length} {parsed.cards.length === 1 ? 'card' : 'cards'}
            </button>
          )}
        </>
      )}
    >
      <div className="fc-editor-form" style={colorVars}>
        <div className="seg" role="tablist" style={{ alignSelf: 'flex-start' }}>
          <button type="button" role="tab" aria-pressed={tab === 'import'} onClick={() => setTab('import')}>
            <Upload size={13} />Importar (Anki / CSV / JSON)
          </button>
          <button type="button" role="tab" aria-pressed={tab === 'export'} onClick={() => setTab('export')}>
            <Download size={13} />Exportar para Anki
          </button>
        </div>

        {tab === 'import' ? (
          <>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              No Anki, exporte o baralho em <b>Pacote de baralhos do Anki (.apkg)</b> ou <b>Notas em texto simples (.txt)</b>. Subbaralhos (como <code>CONCURSOS::Física</code>), <b>negrito</b>, <i>itálico</i>, <u>sublinhado</u> e omissões <code>{'{{c1::...}}'}</code> são importados automaticamente.
            </p>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn" disabled={apkgLoading} onClick={pickImportFile}>
                <Upload size={14} />{apkgLoading ? 'Lendo pacote do Anki…' : 'Escolher arquivo (.apkg, .txt, .csv, .json)'}
              </button>
              {apkgFileName && !apkgLoading && (
                <span style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                  {apkgFileName}
                  <button
                    type="button"
                    className="btn sm ghost"
                    style={{ marginLeft: 6, padding: '2px 6px' }}
                    onClick={() => {
                      setApkgParsed(null);
                      setApkgFileName(null);
                      setDeckMap({});
                    }}
                  >
                    Trocar
                  </button>
                </span>
              )}
              {parsed.cards.length > 0 && (
                <span style={{ fontSize: 12.5, color: 'var(--go)' }}>
                  <Layers size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  {parsed.cards.length} {parsed.cards.length === 1 ? 'card detectado' : 'cards detectados'}
                  {parsed.hasDeckColumn && ` em ${parsed.detectedDecks.length} ${parsed.detectedDecks.length === 1 ? 'baralho' : 'baralhos'}`}
                </span>
              )}
              {parsed.skippedCount > 0 && (
                <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                  ({parsed.skippedCount} {parsed.skippedCount === 1 ? 'item ignorado' : 'itens ignorados'})
                </span>
              )}
            </div>
            {parsed.error && (
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--red)' }}>{parsed.error}</p>
            )}
            {!apkgFileName && (
              <textarea
                className="field"
                rows={4}
                value={rawText}
                onChange={(e) => {
                  setDeckMap({});
                  setApkgParsed(null);
                  setRawText(e.target.value);
                }}
                placeholder={'Ou cole aqui texto exportado do Anki (.txt) ou linhas separadas por Tab / ponto e vírgula:\nPergunta 1;Resposta 1\nTexto com {{c1::omissão}};Observação opcional'}
              />
            )}

            {parsed.hasDeckColumn && parsed.detectedDecks.length > 0 ? (
              <div className="fc-import-map">
                <div className="fc-field-head">
                  <label>Baralhos encontrados no arquivo ({parsed.detectedDecks.length})</label>
                  <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>Cada subbaralho vai para sua matéria</span>
                </div>
                <div className="fc-import-map-list">
                  {parsed.detectedDecks.map((d) => {
                    const val = effectiveDeckMap[d.deckPath] ?? '';
                    const createVal = `${CREATE_PREFIX}${d.suggestedSubject}`;
                    return (
                      <div key={d.deckPath} className="fc-import-map-row">
                        <div className="fc-import-deck-info">
                          <span className="fc-import-deck-name" title={d.deckPath}>{d.suggestedSubject}</span>
                          <span className="fc-import-deck-cnt num">{d.count} {d.count === 1 ? 'card' : 'cards'}</span>
                        </div>
                        <select
                          className="field"
                          value={val}
                          onChange={(e) => setDeckMap((prev) => ({ ...prev, [d.deckPath]: e.target.value }))}
                        >
                          <option value={createVal}>Criar matéria “{d.suggestedSubject}”</option>
                          <option value="">Sem matéria</option>
                          {subjects.map((s) => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="fc-meta-grid">
                <div className="fc-field-wrap">
                  <div className="fc-field-head"><label>Salvar na matéria</label></div>
                  <select className="field" value={subjectId} onChange={(e) => { setSubjectId(e.target.value); setTopicId(''); }}>
                    <option value="">Sem matéria</option>
                    {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div className="fc-field-wrap">
                  <div className="fc-field-head"><label>Assunto</label></div>
                  <select className="field" value={topicId} disabled={!selectedSubject} onChange={(e) => setTopicId(e.target.value)}>
                    <option value="">Geral da matéria</option>
                    {(selectedSubject?.topics || []).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                  </select>
                </div>
              </div>
            )}

            {previewCards.length > 0 && (
              <div className="fc-import-preview">
                <div className="fc-field-head">
                  <label>Prévia de como ficarão os cards ({previewCards.length} de {parsed.cards.length})</label>
                </div>
                <div className="fc-import-preview-list">
                  {previewCards.map((c, idx) => (
                    <div key={idx} className="fc-import-preview-item">
                      <div className="fc-import-preview-meta">
                        <span>{c.kind === 'cloze' ? 'Omissão (Cloze)' : 'Básico'}</span>
                        {c.deckSubject && (
                          <>
                            <span>·</span>
                            <span>{c.deckSubject}</span>
                          </>
                        )}
                        {c.header && (
                          <>
                            <span>·</span>
                            <span>{c.header}</span>
                          </>
                        )}
                        {c.tags.length > 0 && (
                          <>
                            <span>·</span>
                            <span>{c.tags.map((t) => `#${t}`).join(' ')}</span>
                          </>
                        )}
                      </div>
                      <div
                        className="fc-rich fc-import-preview-front"
                        dangerouslySetInnerHTML={{
                          __html:
                            c.kind === 'cloze'
                              ? renderClozeHtml(c.front, extractClozeIndices(c.front)[0] || 1, true)
                              : sanitizeFlashcardHtml(c.front),
                        }}
                      />
                      {c.kind === 'basic' && c.back && (
                        <div
                          className="fc-rich fc-import-preview-back"
                          dangerouslySetInnerHTML={{ __html: sanitizeFlashcardHtml(c.back) }}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Exporte seus baralhos em formato nativo de importação do Anki (com separador Tab, HTML, tags e hierarquia de baralhos por matéria/assunto).
            </p>
            <div className="fc-field-wrap">
              <div className="fc-field-head"><label>Quais flashcards exportar</label></div>
              <select className="field" value={exportScope} onChange={(e) => setExportScope(e.target.value)}>
                <option value="all">Todos os flashcards ({cards.length})</option>
                {subjects.map((s) => {
                  const n = cards.filter((c) => c.subjectId === s.id).length;
                  if (n === 0 && exportScope !== s.id) return null;
                  return <option key={s.id} value={s.id}>{s.name} ({n})</option>;
                })}
                {(exportScope === '_none' || cards.some((c) => !c.subjectId)) && (
                  <option value="_none">Sem matéria ({cards.filter((c) => !c.subjectId).length})</option>
                )}
              </select>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn primary" onClick={handleExportAnki} disabled={exportList.length === 0}>
                <Download size={14} />Exportar para Anki (.txt)
              </button>
              <button type="button" className="btn" onClick={handleExportJson} disabled={exportList.length === 0}>
                <Download size={14} />Exportar backup (.json)
              </button>
            </div>
            <div className="fc-field-wrap" style={{ marginTop: 4 }}>
              <div className="fc-field-head">
                <label>Manter as mesmas cores (negrito / itálico / sublinhado) dentro do Anki</label>
                <button type="button" className="btn sm" onClick={copyCss}>
                  {copiedCss ? <Check size={13} /> : <Copy size={13} />}
                  {copiedCss ? 'Copiado' : 'Copiar CSS'}
                </button>
              </div>
              <pre className="fc-code-box">{cssSnippet}</pre>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
