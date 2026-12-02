/**
 * Fullscreen and landscape, as far as each platform allows.
 *
 * The Fullscreen API covers Chrome, Firefox and Samsung on Android, and Safari
 * on iPadOS 16.4+ (prefixed back to 12). It does **not** exist on iPhone, and
 * no amount of feature detection changes that: Apple has kept element
 * fullscreen to the iPad while video keeps its own `webkitEnterFullscreen`, so
 * [WebKit bug 206854](https://bugs.webkit.org/show_bug.cgi?id=206854) is still
 * open. The answer on an iPhone is the home-screen app — see
 * `public/manifest.webmanifest` and the `apple-mobile-web-app-*` tags — which is
 * why `isStandalone()` is checked before anyone offers a button.
 *
 * Everything here is best-effort and silent on failure. The landscape CSS is
 * what actually guarantees a usable layout.
 */

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
};

const root = document.documentElement as FullscreenElement;
const doc = document as FullscreenDocument;

/** Chromium keeps the browser bars unless you ask it not to. */
const OPTIONS: FullscreenOptions = { navigationUI: 'hide' };

export function immersiveSupported(): boolean {
  return typeof (root.requestFullscreen ?? root.webkitRequestFullscreen) === 'function';
}

export function immersiveActive(): boolean {
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

/**
 * Launched from the home screen: iOS reports `navigator.standalone`, everyone
 * else answers with a display mode. There is no browser chrome to remove, so a
 * fullscreen button here would do nothing.
 */
export function isStandalone(): boolean {
  const ios = (navigator as Navigator & { standalone?: boolean }).standalone;
  if (ios === true) return true;
  if (!window.matchMedia) return false;
  return (
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: standalone)').matches
  );
}

/**
 * Ask for fullscreen, then lock the orientation.
 *
 * Must be called from a user gesture — Chrome requires one and iOS requires one
 * for more or less everything. The lock comes second, and only once fullscreen
 * is on: `orientation.lock()` needs a fullscreen document, so firing it
 * alongside the request (which is what this replaced) always rejected on the one
 * platform that supports both.
 */
export async function requestImmersive(): Promise<boolean> {
  if (isStandalone()) return true;
  try {
    await (root.requestFullscreen?.(OPTIONS) ?? root.webkitRequestFullscreen?.());
  } catch {
    return false; // denied, or not allowed from this gesture
  }
  if (!immersiveActive()) return false;
  await lockLandscape();
  return true;
}

async function lockLandscape(): Promise<void> {
  try {
    await screen.orientation?.lock?.('landscape');
  } catch {
    /* Chromium-only; iOS does not implement it at all */
  }
}

/**
 * Fires on entry and on exit, including the system gesture we cannot block —
 * a swipe, the Android back button, `Esc` on a tablet with a keyboard. Leaving
 * is left to the platform deliberately: every exit gesture is discoverable and
 * always available, so an in-game button for it would only be a place to lose.
 */
export function onImmersiveChange(handler: (active: boolean) => void): () => void {
  const listener = (): void => handler(immersiveActive());
  const events = ['fullscreenchange', 'webkitfullscreenchange'];
  for (const event of events) doc.addEventListener(event, listener);
  return () => {
    for (const event of events) doc.removeEventListener(event, listener);
  };
}
