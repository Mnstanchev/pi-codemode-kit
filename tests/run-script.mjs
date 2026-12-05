// Harness for running a saved script body outside pi (unit mode).
import { readFileSync } from "node:fs";
export async function runScript(scriptPath, ARGS, tools) {
  let src = readFileSync(scriptPath, "utf8");
  src = src.replace(/^\/\/ @options:.*$/m, "");
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFunction("ARGS", "tools", src);
  return await fn(ARGS, tools);
}
