export * from '../../sdk/js/api/terra_viewer'
import {TerraViewer} from '../../sdk/js/api/terra_viewer'

/** Destroy this binding before the viewer to detach listeners and capture. */
export function bindInteraction(viewer: TerraViewer, canvas: HTMLCanvasElement,
  options?: {mode?(): 'move' | 'look'; onStart?(): void}): {destroy(): void}
