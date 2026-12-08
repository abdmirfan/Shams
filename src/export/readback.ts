/**
 * Asynchronous copy of a rectangle of the WebGL canvas into a 2D canvas (review S4).
 *
 * `ctx.drawImage(webglCanvas, ...)` copies the GPU image in one blocking step: the UI thread
 * waits for the GPU to finish the frame and for 16 MB (a 2048 px tile) to come back. Here the
 * copy goes through a WebGL2 pixel-buffer object instead:
 *
 *   1. in the same task as the draw (the canvas does not keep its pixels): readPixels into a
 *      PIXEL_PACK_BUFFER, which only queues the copy on the GPU, then fenceSync;
 *   2. poll clientWaitSync(sync, 0, 0) once per task until the GPU has done it (no waiting);
 *   3. getBufferSubData in bands of rows, each band flipped (GL rows are bottom-up) and
 *      un-premultiplied into an ImageData, one band per task;
 *   4. createImageBitmap + drawImage, so the tile is blended over the strip's background
 *      exactly as drawImage of the WebGL canvas did.
 *
 * WebGL1 (no fences) keeps the old one-step copy.
 */
import type * as THREE from "three";

/** Rows per band: 256 rows of a 2048 px tile are 2 MB, a few ms of copying each. */
const BAND_ROWS = 256;
/** Give up waiting for the GPU after this long and copy anyway (a lost or hung context). */
const FENCE_TIMEOUT_MS = 30_000;

export interface Rect { x: number; y: number; w: number; h: number }

/** Test and diagnostics switch: force the old one-step copy (also `globalThis.__noorSyncReadback = true`). */
export const readbackOptions = { forceSync: false };
const forceSync = () => readbackOptions.forceSync || (globalThis as { __noorSyncReadback?: boolean }).__noorSyncReadback === true;

export type PendingReadback = () => Promise<void>;

type Yield = () => Promise<void>;

/**
 * Starts the copy of `src` (top-left origin, canvas pixels) of the renderer's canvas to `dst`
 * at (dx, dy). Must be called in the task that drew the frame. Returns a function that
 * finishes the copy (awaiting the GPU without blocking) and resolves when `dst` has the pixels.
 */
export function startReadback(
  r: THREE.WebGLRenderer, src: Rect, dst: CanvasRenderingContext2D, dx: number, dy: number, yieldTask: Yield,
): PendingReadback {
  const gl = r.getContext() as WebGL2RenderingContext;
  const webgl2 = typeof (gl as Partial<WebGL2RenderingContext>).fenceSync === "function" && typeof createImageBitmap === "function";
  if (!webgl2 || forceSync()) {
    dst.drawImage(r.domElement, src.x, src.y, src.w, src.h, dx, dy, src.w, src.h);
    return async () => {};
  }
  r.setRenderTarget(null);
  const H = gl.drawingBufferHeight;
  const bytes = src.w * src.h * 4;
  const pbo = gl.createBuffer()!;
  const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  const prevAlign = gl.getParameter(gl.PACK_ALIGNMENT) as number;
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
  gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
  gl.readPixels(src.x, H - src.y - src.h, src.w, src.h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.pixelStorei(gl.PACK_ALIGNMENT, prevAlign);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
  gl.flush();
  const premultiplied = gl.getContextAttributes()?.premultipliedAlpha !== false;

  return async () => {
    try {
      const t0 = performance.now();
      for (;;) {
        const s = gl.clientWaitSync(sync, 0, 0);
        if (s === gl.ALREADY_SIGNALED || s === gl.CONDITION_SATISFIED) break;
        if (s === gl.WAIT_FAILED || gl.isContextLost()) throw new Error("GPU read-back failed");
        if (performance.now() - t0 > FENCE_TIMEOUT_MS) break; // getBufferSubData then waits itself
        await yieldTask();
      }
      const img = new ImageData(src.w, src.h);
      const out = img.data;
      const rowBytes = src.w * 4;
      const band = new Uint8Array(rowBytes * Math.min(BAND_ROWS, src.h));
      // GL row 0 is the bottom of the rectangle; ImageData row 0 is the top.
      for (let gy0 = 0; gy0 < src.h; gy0 += BAND_ROWS) {
        const rows = Math.min(BAND_ROWS, src.h - gy0);
        const view = rows * rowBytes === band.length ? band : band.subarray(0, rows * rowBytes);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, gy0 * rowBytes, view);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        for (let i = 0; i < rows; i++) {
          const o = (src.h - 1 - (gy0 + i)) * rowBytes;
          out.set(view.subarray(i * rowBytes, (i + 1) * rowBytes), o);
          if (premultiplied) unpremultiply(out, o, o + rowBytes);
        }
        await yieldTask();
      }
      const bmp = await createImageBitmap(img, { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
      try {
        dst.drawImage(bmp, dx, dy);
      } finally {
        bmp.close();
      }
    } finally {
      gl.deleteSync(sync);
      gl.deleteBuffer(pbo);
    }
  };
}

/** The canvas holds premultiplied colour (WebGL default); ImageData wants straight colour. */
export function unpremultiply(d: Uint8ClampedArray, from: number, to: number) {
  for (let i = from + 3; i < to; i += 4) {
    const a = d[i];
    if (a === 255 || a === 0) continue;
    const k = 255 / a;
    d[i - 3] = d[i - 3] * k;
    d[i - 2] = d[i - 2] * k;
    d[i - 1] = d[i - 1] * k;
  }
}
