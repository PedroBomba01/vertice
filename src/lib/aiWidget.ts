import { create } from 'zustand';
import { startScreenSnip } from './snip';

export interface AiWidgetRequest {
  text: string;
  images?: string[];
  url?: string;
  title?: string;
  sourceLabel?: string;
}

export interface ActiveAiWidgetRequest extends AiWidgetRequest {
  id: number;
}

export interface PendingAiImagePush {
  dataUrl: string;
  seq: number;
}

interface AiWidgetState {
  request: ActiveAiWidgetRequest | null;
  pendingImagePush: PendingAiImagePush | null;
  open(req: AiWidgetRequest): void;
  appendImage(dataUrl: string): void;
  clearPendingImagePush(): void;
  close(): void;
}

let nextId = 1;
let nextImgSeq = 1;

export const useAiWidget = create<AiWidgetState>((set) => ({
  request: null,
  pendingImagePush: null,
  open(req) {
    set({ request: { ...req, id: nextId++ }, pendingImagePush: null });
  },
  appendImage(dataUrl) {
    set({ pendingImagePush: { dataUrl, seq: nextImgSeq++ } });
  },
  clearPendingImagePush() {
    set({ pendingImagePush: null });
  },
  close() {
    set({ request: null, pendingImagePush: null });
  },
}));

export function openAiWidget(req: AiWidgetRequest) {
  useAiWidget.getState().open(req);
}

export function openAiWidgetWithImage(
  dataUrl: string,
  meta?: Omit<AiWidgetRequest, 'text' | 'images'>,
) {
  if (!dataUrl) return;
  const st = useAiWidget.getState();
  if (st.request) {
    st.appendImage(dataUrl);
  } else {
    st.open({
      text: '',
      images: [dataUrl],
      url: meta?.url,
      title: meta?.title,
      sourceLabel: meta?.sourceLabel,
    });
  }
}

export function startSnipToAi(opts?: {
  hint?: string;
  url?: string;
  title?: string;
  sourceLabel?: string;
}) {
  startScreenSnip({
    hint: opts?.hint || 'Arraste na tela para recortar o print para a IA',
    onCaptured: (dataUrl) => {
      openAiWidgetWithImage(dataUrl, {
        url: opts?.url,
        title: opts?.title,
        sourceLabel: opts?.sourceLabel,
      });
    },
  });
}

export function closeAiWidget() {
  useAiWidget.getState().close();
}
