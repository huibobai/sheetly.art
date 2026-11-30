import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function withTs(abs) {
  if (existsSync(abs)) {
    return abs;
  }
  if (existsSync(`${abs}.ts`)) {
    return `${abs}.ts`;
  }
  if (existsSync(path.join(abs, "index.ts"))) {
    return path.join(abs, "index.ts");
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const abs = withTs(path.join(root, specifier.slice(2)));
    if (abs) {
      return nextResolve(pathToFileURL(abs).href, context);
    }
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const parent = fileURLToPath(context.parentURL);
    if (parent.startsWith(root)) {
      const abs = withTs(path.resolve(path.dirname(parent), specifier));
      if (abs && abs !== path.resolve(path.dirname(parent), specifier)) {
        return nextResolve(pathToFileURL(abs).href, context);
      }
    }
  }
  return nextResolve(specifier, context);
}
