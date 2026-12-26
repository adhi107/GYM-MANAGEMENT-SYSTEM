import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MotionConfig} from 'framer-motion';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import '@fontsource-variable/public-sans/wght.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@formline/design-tokens';
import './styles.css';
import './mobile.css';
import './entry.css';
import './catalogue.css';
import './workspace.css';
import './planning.css';
import './platform.css';
import App from './app';

const queryClient = new QueryClient({defaultOptions:{queries:{retry:false,staleTime:3000}}});
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={queryClient}>
  <MotionConfig reducedMotion="user"><App/></MotionConfig>
</QueryClientProvider></StrictMode>);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Offline shell registration failed',error));
}

