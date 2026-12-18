import { ReactNode } from 'react';
import { toast as sonnerToast } from 'sonner';

type ToastKind = 'success' | 'error' | 'info';

interface ToastApi {
  toast: (message: string, kind?: ToastKind) => void;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function useToast(): ToastApi {
  return {
    toast: (message, kind = 'info') => {
      if (kind === 'success') sonnerToast.success(message);
      else if (kind === 'error') sonnerToast.error(message);
      else sonnerToast(message);
    },
  };
}
