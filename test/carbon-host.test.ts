import { describe, expect, it } from "vitest";
import { carbonRequestFor } from "../src/ui/analyses/carbonhost";

const B = "https://www.oekobaudat.de/OEKOBAU.DAT/resource/processes";
const UUID = "0e6e1e4b-3b6a-4c4c-9a8e-1f2e3d4c5b6a";

describe("ÖKOBAUDAT requests through the app", () => {
  it("passes the client's search and dataset URLs", () => {
    const q = new URLSearchParams({ search: "true", name: "Beton C25/30", format: "JSON", pageSize: "5", startIndex: "0" });
    expect(carbonRequestFor(`${B}?${q}`)).toEqual({ kind: "search", name: "Beton C25/30", pageSize: 5, startIndex: 0 });
    expect(carbonRequestFor(`${B}/${UUID}?format=JSON&view=extended&version=20.24.070`)).toEqual({ kind: "dataset", uuid: UUID, version: "20.24.070" });
    expect(carbonRequestFor(`${B}/${UUID}?format=JSON&view=extended`)).toEqual({ kind: "dataset", uuid: UUID, version: null });
  });
  it("refuses anything else", () => {
    for (const u of [
      "https://evil.example/OEKOBAU.DAT/resource/processes?search=true&name=x&format=JSON",
      "http://www.oekobaudat.de/OEKOBAU.DAT/resource/processes?search=true&name=x&format=JSON",
      `https://user:pw@www.oekobaudat.de/OEKOBAU.DAT/resource/processes?search=true&name=x&format=JSON`,
      `${B}/../flows?format=JSON`,
      `${B}/${UUID}/exchanges?format=JSON&view=extended`,
      `${B}?search=true&name=x&format=XML`,
      `${B}?search=true&name=x&format=JSON&pageSize=-1`,
      "not a url",
    ]) expect(carbonRequestFor(u), u).toBeNull();
  });
});
