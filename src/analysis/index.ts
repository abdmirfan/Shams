/**
 * Sun-hours analysis engine: public API.
 *
 * Typical flow (main thread):
 *   const ctxGeoms = collectWorldGeometries(model.root);            // context.ts
 *   const bvh = buildContext(ctxGeoms);                              // context.ts
 *   const grid = surfaceGrid(analysisGeoms, 0.5);                    // grid.ts (or groundGrid)
 *   const sun = sunVectors({ ...site, northDeg }, period);           // sunvectors.ts
 *   pool.setContext(bvh);                                            // pool.ts
 *   const hours = await pool.run({ points: grid.centroids, normals: grid.normals, sun,
 *                                  twoSided: grid.kind !== "ground" }, { onProgress, signal });
 *   const legend = sunHoursLegend(hours);                            // colors.ts
 *   const geometry = gridGeometry(grid, true);                       // grid.ts
 *   geometry.setAttribute("value", new THREE.BufferAttribute(gridVertexValues(grid, hours, true), 1)); // smooth.ts
 *   // (flat: gridGeometry(grid) + gridVertexColors(grid.triangleCell, hours, legend) as "color")
 */
export * from "./grid";
export * from "./sunvectors";
export * from "./sunhours";
export * from "./context";
export * from "./colors";
export * from "./legendrange";
export * from "./smooth";
export * from "./pool";
export * from "./sky";
export * from "./radiation";
