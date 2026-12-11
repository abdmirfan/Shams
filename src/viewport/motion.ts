/**
 * Simplified view while the camera moves (standing rule: display level of
 * detail only while the camera moves, never in a still image or an export).
 *
 * When frames drawn back to back while navigating take longer than `slowMs`
 * for `slowFrames` frames in a row, the view goes "light": the viewport draws
 * at pixel ratio 1, hides edge lines and skips ambient occlusion. `settleMs`
 * after the last camera move the full view comes back and is drawn once more.
 * Nothing changes on a machine that keeps up.
 */
export interface MotionOptions {
  slowMs: number;
  slowFrames: number;
  settleMs: number;
}

export const MOTION_DEFAULTS: MotionOptions = { slowMs: 1000 / 24, slowFrames: 3, settleMs: 250 };

export class MotionQuality {
  light = false;
  private slow = 0;
  private moving = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private apply: (light: boolean) => void,
    private opts: MotionOptions = { ...MOTION_DEFAULTS },
  ) {}

  /** The camera moved (navigation): stays "moving" until `settleMs` without a move. */
  moved() {
    this.moving = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.settle(), this.opts.settleMs);
  }

  /** The time between two frames drawn back to back. Counts only while moving. */
  frame(dtMs: number) {
    if (!this.moving || this.light) return;
    this.slow = dtMs > this.opts.slowMs ? this.slow + 1 : 0;
    if (this.slow >= this.opts.slowFrames) {
      this.light = true;
      this.apply(true);
    }
  }

  /** Back to the full view now (the camera stopped, or an export starts). */
  settle() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.moving = false;
    this.slow = 0;
    if (this.light) {
      this.light = false;
      this.apply(false);
    }
  }
}
