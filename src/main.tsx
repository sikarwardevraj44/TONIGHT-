import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

window.addEventListener(
  'error',
  (event) => {
    const fromExtension =
      typeof event.filename === 'string' && event.filename.startsWith('chrome-extension://');
    const isFetchGetterError =
      typeof event.message === 'string' && event.message.includes('Cannot set property fetch');
    if (fromExtension && isFetchGetterError) {
      event.preventDefault();
    }
  },
  true
);

createRoot(document.getElementById('root')!).render(<App />);
