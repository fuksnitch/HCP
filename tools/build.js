import {cpSync, readdirSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {seed, validateLibrary} from "../library.js";

validateLibrary(seed);
for (const file of readdirSync("public").filter(file => file.endsWith(".js"))) {
  const result = spawnSync(process.execPath, ["--check", "public/" + file], {stdio: "inherit"});
  if (result.status !== 0) process.exit(result.status || 1);
}
cpSync("public", "dist", {recursive: true});
console.log("Сборка готова · " + seed.operations.length + " операций");
