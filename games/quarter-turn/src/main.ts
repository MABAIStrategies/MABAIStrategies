import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import './style.css';
import { App } from './app';

// Taken before the game touches the page: this is what Export Code saves.
const SOURCE = `<!doctype html>\n${document.documentElement.outerHTML}`;

async function boot() {
  const loader = document.getElementById('loader')!;
  try {
    // The letter texture is drawn from this font, so it has to be ready first.
    await Promise.race([
      Promise.all(['500', '600', '700'].map(w => document.fonts.load(`${w} 40px Barlow`))),
      new Promise(r => setTimeout(r, 3000)),
    ]);
    const app = new App(document.getElementById('scene') as HTMLCanvasElement, SOURCE);
    if (import.meta.env.DEV || location.hash === '#debug') Object.assign(window, { app });
    await app.start();
    loader.classList.add('done');
    setTimeout(() => loader.remove(), 700);
  } catch (e) {
    console.error(e);
    loader.innerHTML = '<p>Quarter Turn could not start</p><small>It needs WebGL 2. Try the current Chrome, Edge, Firefox or Safari.</small>';
  }
}

void boot();
