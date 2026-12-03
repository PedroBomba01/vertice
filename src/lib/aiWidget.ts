import { create } from 'zustand';

export interface AiWidgetRequest {
  text: string;
  url?: string;
  title?: string;
  sourceLabel?: string;
}

export interface ActiveAiWidgetRequest extends AiWidgetRequest {
  id: number;
}

interface AiWidgetState {
  request: ActiveAiWidgetRequest | null;
  open(req: AiWidgetRequest): void;
  close(): void;
}

let nextId = 1;

export const useAiWidget = create<AiWidgetState>((set) => ({
  request: null,
  open(req) {
    set({ request: { ...req, id: nextId++ } });
  },
  close() {
    set({ request: null });
  },
}));

export function openAiWidget(req: AiWidgetRequest) {
  useAiWidget.getState().open(req);
}

export function closeAiWidget() {
  useAiWidget.getState().close();
}
