// Standing rule: a simpler view only while the camera moves, and only when frames are slow.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionQuality } from "../src/viewport/motion";

describe("simplified view while moving", () => {
  let calls: boolean[];
  let mq: MotionQuality;
  beforeEach(() => {
    vi.useFakeTimers();
    calls = [];
    mq = new MotionQuality((l) => calls.push(l), { slowMs: 40, slowFrames: 3, settleMs: 250 });
  });
  afterEach(() => vi.useRealTimers());

  it("never changes the view on a machine that keeps up", () => {
    for (let i = 0; i < 100; i++) { mq.moved(); mq.frame(16); }
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual([]);
  });

  it("slow frames that are not camera moves (sun animation, chunk building) change nothing", () => {
    for (let i = 0; i < 10; i++) mq.frame(200);
    expect(calls).toEqual([]);
  });

  it("goes light after 3 slow frames in a row while moving, and back to full after the camera stops", () => {
    mq.moved(); mq.frame(60); mq.frame(16); mq.frame(60); mq.frame(60);
    expect(calls).toEqual([]); // a fast frame resets the count
    mq.moved(); mq.frame(60);
    expect(calls).toEqual([true]);
    mq.frame(60);
    expect(calls).toEqual([true]); // once
    vi.advanceTimersByTime(200);
    mq.moved(); // still moving: stays light
    vi.advanceTimersByTime(200);
    expect(calls).toEqual([true]);
    vi.advanceTimersByTime(60);
    expect(calls).toEqual([true, false]);
    expect(mq.light).toBe(false);
  });

  it("an export settles at once", () => {
    for (let i = 0; i < 3; i++) { mq.moved(); mq.frame(100); }
    expect(mq.light).toBe(true);
    mq.settle();
    expect(calls).toEqual([true, false]);
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual([true, false]);
  });
});
