// rhino3dm ships an ES-module build next to its main file; typed loosely here.
declare module "rhino3dm/rhino3dm.module.js" {
  const factory: (opts?: { locateFile?: (path: string) => string }) => Promise<any>;
  export default factory;
}

/** Injected by vite.config.ts from package.json. */
declare const __APP_VERSION__: string;
