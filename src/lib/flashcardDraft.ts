import { create } from 'zustand';
import type { Flashcard, FlashcardKind, FlashcardSource } from './types';

export interface FlashcardDraft {
  editCard?: Flashcard;
  kind?: FlashcardKind;
  front?: string;
  back?: string;
  extra?: string;
  subjectId?: string;
  topicId?: string;
  tags?: string[];
  source?: FlashcardSource;
  /** Trecho bruto opcional para gerar sugestões com IA dentro do modal */
  aiSourceText?: string;
}

interface FlashcardDraftStore {
  draft: FlashcardDraft | null;
  open: (draft?: FlashcardDraft) => void;
  close: () => void;
}

export const useFlashcardDraft = create<FlashcardDraftStore>((set) => ({
  draft: null,
  open: (draft = {}) => set({ draft }),
  close: () => set({ draft: null }),
}));

export function openFlashcardModal(draft?: FlashcardDraft) {
  useFlashcardDraft.getState().open(draft);
}

export function closeFlashcardModal() {
  useFlashcardDraft.getState().close();
}
