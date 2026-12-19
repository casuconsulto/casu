#!/usr/bin/env bun
/** cli surface: argv in, string out; main() is testable without a process. */
import { greet, add } from "./lib.js";
/** run the cli for argv (no program name). */
export function main(argv = []) {
  if (argv[0] === "add") return String(add(Number(argv[1]), Number(argv[2])));
  return greet(argv[0]);
}
if (import.meta.main) console.log(main(process.argv.slice(2)));
