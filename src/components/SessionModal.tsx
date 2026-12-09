import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ANKI_SUBJECT_ID, useStore } from '../lib/store';
import type { Session } from '../lib/types';
import { dayKey, fmtMinutes, todayKey } from '../lib/util';
import { Modal } from './ui';
import { ask } from '../lib/confirm';

const PRESETS = [15, 25, 30, 45, 60, 90, 120];

export function SessionModal({
  session,
  defaultDate,
  defaultSubjectId,
  onClose,
}: {
  session?: Session | null;
  defaultDate?: string;
  defaultSubjectId?: string;
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const { addManualSession, updateSession, removeSession, notify } = useStore.getState();

  const editing = Boolean(session);
  const [date, setDate] = useState<string>(() => (session ? dayKey(session.start) : defaultDate || todayKey()));
  const [minutes, setMinutes] = useState<number>(() => (session ? session.minutes : 45));
  const [subjectId, setSubjectId] = useState<string>(() => (session ? session.subjectId || '' : defaultSubjectId || ''));

  const valid = Number.isFinite(minutes) && minutes >= 1 && minutes <= 1440 && /^\d{4}-\d{2}-\d{2}$/.test(date);

  const save = (close: () => void) => {
    if (!valid) return;
    if (session) {
      updateSession(session.id, {
        date,
        minutes,
        subjectId: subjectId || null,
      });
      notify(`Sessão atualizada (${fmtMinutes(minutes)}).`);
    } else {
      addManualSession({
        date,
        minutes,
        subjectId: subjectId || undefined,
      });
      notify(`Estudo registrado: ${fmtMinutes(minutes)}.`);
    }
    close();
  };

  const handleDelete = async (close: () => void) => {
    if (!session) return;
    const ok = await ask('Excluir esta sessão de estudo?', {
      text: `${fmtMinutes(session.minutes)} serão removidos do seu histórico.`,
      action: 'Excluir sessão',
      danger: true,
    });
    if (ok) {
      removeSession(session.id);
      notify('Sessão removida.');
      close();
    }
  };

  return (
    <Modal
      title={editing ? 'Editar sessão de estudo' : 'Registrar estudo manual'}
      onClose={onClose}
      footer={(close) => (
        <>
          {editing && (
            <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => handleDelete(close)}>
              <Trash2 />Excluir
            </button>
          )}
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!valid} onClick={() => save(close)}>
            {editing ? 'Salvar alterações' : 'Registrar estudo'}
          </button>
        </>
      )}
    >
      {(close) => (
        <>
          <div>
            <label className="label" htmlFor="sess-subj">Matéria</label>
            <select
              id="sess-subj"
              className="field"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
            >
              <option value="">Sem matéria</option>
              <option value={ANKI_SUBJECT_ID}>Anki</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>

          <div className="sess-form-grid">
            <div>
              <label className="label" htmlFor="sess-date">Data</label>
              <input
                id="sess-date"
                type="date"
                className="field"
                max={todayKey()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor="sess-min">Duração (minutos)</label>
              <input
                id="sess-min"
                type="number"
                className="field num"
                min={1}
                max={1440}
                step={5}
                autoFocus
                value={minutes}
                onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))}
                onKeyDown={(e) => e.key === 'Enter' && valid && save(close)}
              />
            </div>
          </div>

          <div className="sess-presets" role="group" aria-label="Durações rápidas">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                className={`sess-preset num${minutes === p ? ' on' : ''}`}
                onClick={() => setMinutes(p)}
              >
                {fmtMinutes(p)}
              </button>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 0 }}>
            Use para registrar aulas presenciais, leitura impressa ou ajustar um foco já gravado.
          </p>
        </>
      )}
    </Modal>
  );
}
