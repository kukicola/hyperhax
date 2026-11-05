import './transfer';
import '@fontsource-variable/inter';
import '@fontsource/chakra-petch/500.css';
import '@fontsource/chakra-petch/700.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './client';
import './styles.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
