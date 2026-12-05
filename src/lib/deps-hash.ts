/**
 * Isomorphic deterministic content & dependency manifest hashing.
 * Runs synchronously in both Node.js and browser environments.
 */

function fnv1aHex(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function fastContentFingerprint(content: string): string {
  const lenHex = content.length.toString(16).padStart(8, "0");
  return `${lenHex}-${fnv1aHex(content, 0x811c9dc5)}-${fnv1aHex(content, 0x9e3779b9)}`;
}

export function extractDependencyManifestKey(packageJsonContent: string): string {
  try {
    const parsed = JSON.parse(packageJsonContent) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    const normalizeDeps = (record?: Record<string, string>) => {
      if (!record || typeof record !== "object") return [];
      return Object.entries(record)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}@${v}`);
    };
    return JSON.stringify({
      d: normalizeDeps(parsed.dependencies),
      dd: normalizeDeps(parsed.devDependencies),
      od: normalizeDeps(parsed.optionalDependencies),
      pd: normalizeDeps(parsed.peerDependencies),
    });
  } catch {
    return packageJsonContent;
  }
}

export function computeDependenciesHash(
  packageJsonContent?: string,
  lockfileContent?: string
): string | null {
  if (!packageJsonContent) return null;
  const manifestKey = extractDependencyManifestKey(packageJsonContent);
  const combined = lockfileContent
    ? `${manifestKey}\n---lock---\n${fastContentFingerprint(lockfileContent)}`
    : manifestKey;
  return fastContentFingerprint(combined);
}
