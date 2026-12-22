export type ViewFilter = 'all' | 'image' | 'video' | 'favorite';

export type ToastKind = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
}
