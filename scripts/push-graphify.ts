// Push the graphify output of the Obsidian vault to the portal.
//   PORTAL_URL=https://portail.example PORTAL_API_KEY=akab_... npm run graphify:push [-- <folder>]
// The key needs the "graphify.manage" right and write access. Default folder: C:\ObsidianAKAB\graphify-out
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2] ?? "C:\ObsidianAKAB\graphify-out";
const url = process.env.PORTAL_URL?.replace(/\/+$/, "");
const key = process.env.PORTAL_API_KEY;
if (!url || !key) {
  console.error("Set PORTAL_URL and PORTAL_API_KEY (an API key with graphify.manage and write access).");
  process.exit(1);
}
const graphFile = path.join(dir, "graph.json");
if (!fs.existsSync(graphFile)) {
  console.error(`No graph.json in ${dir}`);
  process.exit(1);
}
const graph = JSON.parse(fs.readFileSync(graphFile, "utf8"));
const reportFile = path.join(dir, "GRAPH_REPORT.md");
const report = fs.existsSync(reportFile) ? fs.readFileSync(reportFile, "utf8") : undefined;
const res = await fetch(`${url}/api/graphify`, {
  method: "PUT",
  headers: { "content-type": "application/json", authorization: `Bearer ${key}`, origin: url },
  body: JSON.stringify({ graph, report }),
});
const text = await res.text();
if (!res.ok) {
  console.error(`Refused (${res.status}): ${text.slice(0, 300)}`);
  process.exit(1);
}
const r = JSON.parse(text) as { nodes: number; edges: number; communities: number };
console.log(`Uploaded: ${r.nodes} nodes, ${r.edges} edges, ${r.communities} communities.`);
