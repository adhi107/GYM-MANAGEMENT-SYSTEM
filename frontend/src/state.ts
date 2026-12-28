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
function applyTheme(theme:State['theme']) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme === 'dark' ? '#080808' : '#f3f4f0');
}
applyTheme(initialTheme);

export const useApp = create<State>((set, get) => ({
  session: null,
  theme: initialTheme,
  notice: '',
  setNotice: notice => set({notice}),
  toggleTheme: () => {
    const theme = get().theme === 'light' ? 'dark' : 'light';
    localStorage.setItem('formline-theme', theme);
    applyTheme(theme);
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

export function downloadTable(name:string, headers:string[], rows:(string|number|null|undefined)[][]) {
  const lines = [headers,...rows].map(row => row.map(value => {
    const raw = String(value ?? '');
    const text = typeof value === 'string' && (/^\s*[=+@-]/u.test(raw) || /^[\t\r\n]/u.test(raw)) ? "'"+raw : raw;
    return '"'+text.replaceAll('"','""')+'"';
  }).join(','));
  download(new Blob(['\uFEFF',lines.join('\r\n')],{type:'text/csv;charset=utf-8'}),name);
}

export function showError(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

