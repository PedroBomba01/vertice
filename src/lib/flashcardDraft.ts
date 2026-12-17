import { create } from 'zustand';
import type { Flashcard, FlashcardKind, FlashcardOcclusion, FlashcardSource } from './types';

export interface FlashcardDraft {
  editCard?: Flashcard;
  kind?: FlashcardKind;
  front?: string;
  back?: string;
  extra?: string;
  occlusion?: FlashcardOcclusion;
  subjectId?: string;
  topicId?: string;
  tags?: string[];
  source?: FlashcardSource;
  /** Trecho bruto opcional para gerar sugestões com IA dentro do widget */
  aiSourceText?: string;
}

export interface ActiveFlashcardDraft extends FlashcardDraft {
  id: number;
}

interface FlashcardDraftStore {
  draft: ActiveFlashcardDraft | null;
  focusSeq: number;
  open: (draft?: FlashcardDraft) => void;
  close: () => void;
}

let nextDraftId = 1;

function hasDraftPayload(draft?: FlashcardDraft): boolean {
  if (!draft) return false;
  return Boolean(
    draft.editCard
    || draft.front
    || draft.back
    || draft.extra
    || draft.occlusion
    || draft.aiSourceText
    || draft.source
    || (draft.tags && draft.tags.length > 0),
  );
}

export const useFlashcardDraft = create<FlashcardDraftStore>((set) => ({
  draft: null,
  focusSeq: 0,
  open: (draft = {}) =>
    set((state) => {
      // Se o widget já está aberto criando um card e o usuário clicou só em "Novo flashcard",
      // apenas traz o widget de volta/desminimiza sem apagar o que estava digitando.
      if (state.draft && !state.draft.editCard && !hasDraftPayload(draft)) {
        return {
          focusSeq: state.focusSeq + 1,
        };
      }
      return {
        draft: { ...draft, id: nextDraftId++ },
        focusSeq: state.focusSeq + 1,
      };
    }),
  close: () => set({ draft: null }),
}));

export function openFlashcardModal(draft?: FlashcardDraft) {
  useFlashcardDraft.getState().open(draft);
}

export function closeFlashcardModal() {
  useFlashcardDraft.getState().close();
}
