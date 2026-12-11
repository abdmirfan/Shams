/** Worker entry for room making (rooms.ts), started by rooms-client.ts. */
import { makeRooms, type RoomInput, type RoomOptions } from "./rooms";

self.onmessage = (ev: MessageEvent<{ input: RoomInput; opts?: RoomOptions }>) => {
  try {
    (self as unknown as Worker).postMessage({ result: makeRooms(ev.data.input, ev.data.opts) });
  } catch (e) {
    (self as unknown as Worker).postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
