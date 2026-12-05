import {cpSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";

const site = new URL(process.argv[2]);
if (site.protocol !== "https:" || site.origin !== site.href.slice(0, -1)) {
  throw new Error("Укажите HTTPS-домен работающего сервера без пути");
}
const origin = site.origin;
const out = "dist-pages/";
mkdirSync(out, {recursive: true});
for (const file of ["builder.css", "review.css", "site.css", "bootstrap.js", "engine.js", "review.js", "snapshot.js", "word-runs.js"]) {
  cpSync("public/" + file, out + file);
}
const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; connect-src ' + origin + '">';
const referrer = '<meta name="referrer" content="no-referrer">';
const decorate = html => html.replace("</head>", csp + "\n" + referrer + "\n</head>");
const links = html => html.replaceAll('href="/admin"', 'href="' + origin + '/admin"');
const home = links(readFileSync("public/home.html", "utf8")).replace('href="/builder"', 'href="./builder.html"');
const builder = links(readFileSync("public/builder.html", "utf8")).replace("</head>",
  '<meta name="hcp-library-url" content="' + origin + '/api/library">\n</head>');
writeFileSync(out + "index.html", decorate(home));
writeFileSync(out + "builder.html", decorate(builder));
writeFileSync(out + ".nojekyll", "");
