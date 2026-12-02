import './style.css';
import { Game, type StatusTone } from './game/Game';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
const lockHint = document.querySelector<HTMLElement>('#lock-hint');
const status = document.querySelector<HTMLElement>('#loading');

if (!canvas) throw new Error('#game canvas is missing from index.html');

function setStatus(message: string, tone: StatusTone = 'info'): void {
  if (!status) return;
  status.textContent = message;
  status.dataset.tone = tone;
}

document.body.dataset.pointerLocked = 'false';

async function boot(): Promise<void> {
  setStatus('Building the shop...');

  let game: Game;
  try {
    game = await Game.create({ canvas: canvas!, onStatus: setStatus });
  } catch (error) {
    console.error(error);
    setStatus('Could not start the 3D renderer. Try a different browser.', 'error');
    return;
  }

  game.start();

  // Dev-only global so the headless smoke test (and you, in the console) can
  // read the simulation state. Stripped from production builds.
  if (import.meta.env.DEV) {
    Object.assign(window, { __shelfLife: { game } });
  }

  // The overlay covers the canvas, so it has to forward the gesture that grants
  // control: a pointer lock on a desktop, the first tap on a touch screen. Once
  // control is taken the overlay is visibility:hidden and stops receiving events.
  lockHint?.addEventListener('click', () => {
    game.beginControl();
  });
  lockHint?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      game.beginControl();
    }
  });

  // End-of-shift results: start a new shift by reloading the page.
  const restart = document.querySelector<HTMLElement>('#results-restart');
  restart?.addEventListener('click', () => {
    location.reload();
  });
}

void boot();
