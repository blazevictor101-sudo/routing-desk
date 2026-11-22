import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QUERY_DEFAULTS } from './api/queryDefaults';
import { App } from './App';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/queue.css';
import './styles/side.css';
import './styles/drawer.css';
import './styles/modal.css';

const queryClient = new QueryClient({ defaultOptions: QUERY_DEFAULTS });

const root = document.getElementById('root');
if (!root) throw new Error('index.html is missing the #root element.');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
