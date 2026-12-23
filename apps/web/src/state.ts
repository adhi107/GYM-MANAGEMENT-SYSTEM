import {makeApi} from '@formline/api-client';
import type {Session} from '@formline/shared-types';
import {create} from 'zustand';

type State = {
  session: Session | null;
  theme: 'dark' | 'light';
  notice: string;
  setNotice: (notice: string) => void;
  toggleTheme: () => void;
};

const initialTheme = globalThis.localStorage?.getItem('formline-theme') === 'light' ? 'light' : 'dark';
if (typeof document !== 'undefined') document.documentElement.dataset.theme = initialTheme;

export const useApp = create<State>((set, get) => ({
  session: null,
  theme: initialTheme,
  notice: '',
  setNotice: notice => set({notice}),
  toggleTheme: () => {
    const theme = get().theme === 'light' ? 'dark' : 'light';
    localStorage.setItem('formline-theme', theme);
    document.documentElement.dataset.theme = theme;
    set({theme});
  },
}));

export const api = makeApi('/api/v1', 'web', () => useApp.getState().session, session => useApp.setState({session}));

export function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function showError(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

