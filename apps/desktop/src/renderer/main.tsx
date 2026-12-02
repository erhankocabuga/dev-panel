import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App';

async function bootstrap() {
  // Browser preview (no Electron preload): install the in-memory fake API.
  if (typeof window.dl === 'undefined') {
    const { installMockApi } = await import('./dev/mockApi');
    installMockApi();
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
