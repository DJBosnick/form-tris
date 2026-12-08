import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles/theme.css';
import './styles/app.css';

// uploaded pictures bigger than 128px are photos or detailed art, they scale smoothly. small pixel art stays sharp.
// load events don't bubble, so this listens while they travel down
document.addEventListener(
  'load',
  (e) => {
    const img = e.target;
    if (img.tagName === 'IMG' && img.src.includes('/avatars/')) img.classList.toggle('smooth', img.naturalWidth > 128);
  },
  true
);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
