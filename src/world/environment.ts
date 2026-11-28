import { PMREMGenerator, type Scene, type WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/**
 * Give every PBR material something to reflect.
 *
 * Metals show only reflected light. With no environment in the scene, any
 * material with a meaningful `metalness` renders pure black -- which is exactly
 * what happened to the shelving before this existed. A pre-filtered room
 * environment fixes it and lifts the ambient lighting in one step.
 *
 * @param intensity How much of the environment tints the scene. Above ~0.8 the
 *   shop starts to look foggy rather than lit.
 */
export function applyRoomEnvironment(
  renderer: WebGLRenderer,
  scene: Scene,
  intensity = 0.6,
): void {
  const generator = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  // The render target is kept: its texture is now `scene.environment`.
  const target = generator.fromScene(room, 0.04);

  scene.environment = target.texture;
  scene.environmentIntensity = intensity;

  room.dispose();
  generator.dispose();
}
