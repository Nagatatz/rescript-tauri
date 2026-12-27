import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function matrix(tags) {
  if (!tags || typeof tags !== "object" || Array.isArray(tags) || !Object.hasOwn(tags, "latest")) {
    throw new Error("Expected npm dist-tags with a latest release");
  }
  return Object.entries(tags)
    .filter(([tag]) => /^(latest|next|beta|alpha|rc)(-\d+)?$/.test(tag))
    .map(([tag, version]) => {
      if (typeof version !== "string" || !/^\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?$/.test(version)) {
        throw new Error("Invalid ReScript version for " + tag);
      }
      return { tag, version };
    });
}

export function discover(run = execFileSync) {
  const output = run("npm", ["view", "rescript", "dist-tags", "--json"], { encoding: "utf8" });
  return matrix(JSON.parse(output));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("include=" + JSON.stringify(discover()));
}
