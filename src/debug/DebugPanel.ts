import GUI from 'lil-gui';
import type { WebGLRenderer } from 'three';

export type CameraMode = 'first-person' | 'orbit';
export type TeleportTarget = 'spawn' | 'aisle-left' | 'aisle-right' | 'back-aisle' | 'overstock';

export interface DebugPanelOptions {
  onCameraMode: (mode: CameraMode) => void;
  onTeleport: (target: TeleportTarget) => void;
  /** Static facts about the generated shop. Shown read-only. */
  planogram?: { seed: number; bays: number; slots: number; facings: number };
}

/**
 * Developer overlay: camera switching, teleports and a frame readout.
 *
 * The frame numbers are written into our own DOM element rather than a lil-gui
 * controller with `.listen()`. Listening depends on lil-gui's internal animation
 * loop, which is one more thing that can silently stop refreshing.
 */
export class DebugPanel {
  readonly state = {
    cameraMode: 'first-person' as CameraMode,
    headBob: true,
  };

  private readonly gui: GUI;
  private readonly statsElement: HTMLElement | null;
  private readonly fpsElement: HTMLElement | null;
  private readonly callsElement: HTMLElement | null;
  private readonly trisElement: HTMLElement | null;
  private readonly fillElement: HTMLElement | null;
  private cameraController: { updateDisplay: () => void } | null = null;

  private guiVisible = true;
  private sampleElapsed = 0;
  private sampleFrames = 0;

  constructor(private readonly options: DebugPanelOptions) {
    this.statsElement = document.querySelector<HTMLElement>('#stats');
    this.fpsElement = document.querySelector<HTMLElement>('#stat-fps');
    this.callsElement = document.querySelector<HTMLElement>('#stat-calls');
    this.trisElement = document.querySelector<HTMLElement>('#stat-tris');
    this.fillElement = document.querySelector<HTMLElement>('#stat-fill');

    this.gui = new GUI({ title: 'Debug (H to hide)' });

    const cameraFolder = this.gui.addFolder('Camera');
    this.cameraController = cameraFolder
      .add(this.state, 'cameraMode', ['first-person', 'orbit'] as CameraMode[])
      .name('Mode (P)')
      .onChange((value: CameraMode) => options.onCameraMode(value));

    const teleportFolder = this.gui.addFolder('Teleport');
    for (const target of ['spawn', 'aisle-left', 'aisle-right', 'back-aisle', 'overstock'] as TeleportTarget[]) {
      teleportFolder
        .add({ go: () => options.onTeleport(target) }, 'go')
        .name(target);
    }

    this.gui.add(this.state, 'headBob').name('Head bob');

    if (options.planogram) {
      const summary = options.planogram;
      const folder = this.gui.addFolder('Planogram');
      folder.add(summary, 'seed').disable();
      folder.add(summary, 'bays').disable();
      folder.add(summary, 'slots').disable();
      folder.add(summary, 'facings').disable();
    }

    window.addEventListener('keydown', this.onKeyDown);
  }

  get headBobEnabled(): boolean {
    return this.state.headBob;
  }

  /**
   * The game owns the actual camera mode; this mirrors it into the dropdown so
   * a `P` keypress and a dropdown change cannot drift apart.
   */
  syncCameraMode(mode: CameraMode): void {
    if (this.state.cameraMode === mode) return;
    this.state.cameraMode = mode;
    this.cameraController?.updateDisplay();
  }

  /** Refresh the readout. Call once per rendered frame, after drawing. */
  tick(
    frameDt: number,
    renderer: WebGLRenderer,
    fill?: { filled: number; facings: number },
  ): void {
    this.sampleElapsed += frameDt;
    this.sampleFrames += 1;

    // Twice a second is plenty for a human reading numbers, and keeps DOM
    // writes off the hot path.
    if (this.sampleElapsed < 0.5) return;

    if (this.fpsElement) {
      this.fpsElement.textContent = String(Math.round(this.sampleFrames / this.sampleElapsed));
    }
    if (this.callsElement) {
      this.callsElement.textContent = String(renderer.info.render.calls);
    }
    if (this.trisElement) {
      this.trisElement.textContent = formatCount(renderer.info.render.triangles);
    }
    if (fill && this.fillElement) {
      this.fillElement.textContent = `${fill.filled}/${fill.facings}`;
    }

    this.sampleElapsed = 0;
    this.sampleFrames = 0;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.gui.destroy();
  }

  /** Shows or hides the panel and the frame readout. Touch hides it at boot. */
  setVisible(visible: boolean): void {
    this.guiVisible = visible;
    this.gui.show(visible);
    this.statsElement?.classList.toggle('hidden', !visible);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (isTypingTarget(event.target)) return;

    if (event.code === 'KeyP') {
      // Only request the change; the game confirms it via syncCameraMode.
      const next: CameraMode =
        this.state.cameraMode === 'first-person' ? 'orbit' : 'first-person';
      this.options.onCameraMode(next);
    } else if (event.code === 'KeyH') {
      this.setVisible(!this.guiVisible);
    }
  };
}

/** 3096 -> "3.1k". Keeps the readout narrow. */
function formatCount(value: number): string {
  if (value < 1000) return String(value);
  return `${(value / 1000).toFixed(1)}k`;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  );
}
