import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {build} from "esbuild";
import {routes} from "../deployment.js";

const projectId = process.argv[2] ?? JSON.parse(readFileSync(".openai/hosting.json", "utf8")).project_id;
if (!/^appgprj_[a-z0-9]+$/u.test(projectId ?? "")) throw new Error("Укажите ID проекта Sites");
const assets = Object.fromEntries([...routes.values()].map(([file]) =>
  [file, readFileSync("public/" + file, "utf8")]));

await build({
  entryPoints: ["hosting/worker.js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  outfile: "dist/server/index.js",
  plugins: [{
    name: "local-static-assets",
    setup(builder) {
      builder.onResolve({filter: /assets\.generated\.js$/}, () => ({path: "assets", namespace: "hcp"}));
      builder.onLoad({filter: /^assets$/, namespace: "hcp"}, () => ({
        contents: "export const assets = " + JSON.stringify(assets),
        loader: "js",
      }));
    },
  }],
});
mkdirSync("dist/.openai", {recursive: true});
writeFileSync("dist/.openai/hosting.json", JSON.stringify({project_id: projectId, d1: null, r2: "BUCKET"}) + "\n");
