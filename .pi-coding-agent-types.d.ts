// Minimal type surface for the kit's extensions (installed pi package is ESM runtime, not bundled types).
export interface ExtensionAPI {
  on(name: string, handler: (event: any, ctx: any) => any): void;
  registerCommand(...args: any[]): void;
  [k: string]: any;
}
