import { PackageEdge, PackageNode, RelationshipType, ROOT_PACKAGE_ID, UnresolvedPackage } from '@depradar/schema';
import { LogLevel, Print } from '@/utils/print';
import { stripUrlCredentials } from '@/utils/url';

export { ROOT_PACKAGE_ID };

/** The packages in a lockfile and how they depend on each other. */
export interface DependencyGraph {
  packages: PackageNode[];
  relationships: PackageEdge[];
}

/**
 * When a parent reaches the same child for several reasons (a package listed in both `dependencies`
 * and `devDependencies`, or two workspaces depending on it differently) one edge is kept: the
 * strongest reason the child is installed. Lower wins.
 */
const RELATIONSHIP_PRECEDENCE: Record<RelationshipType, number> = {
  [RelationshipType.BundledDependency]: 0,
  [RelationshipType.Dependency]: 1,
  [RelationshipType.OptionalDependency]: 2,
  [RelationshipType.PeerDependency]: 3,
  [RelationshipType.DevDependency]: 4,
};

/** Removes credentials from a URL, and the folders from the path of a file on this machine. */
const cleanSource = (value: string) => stripUrlCredentials(value).replace(/^file:.*[\\/]/, 'file:');

/** Packages without a version as they are sent: each once, in a stable order. Being needed outside development wins. */
export function collectUnresolved(packages: UnresolvedPackage[]): UnresolvedPackage[] {
  const byKey = new Map<string, UnresolvedPackage>();
  for (const { name, range: rawRange, type } of packages) {
    const range = rawRange && cleanSource(rawRange);
    const key = `${name}\0${range ?? ''}`;
    if (byKey.get(key)?.type !== RelationshipType.Dependency) byKey.set(key, { name, ...(range && { range }), type });
  }
  return [...byKey].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, item]) => item);
}

export function packageId(name: string, version: string): string {
  return `${name}@${version}`;
}

/** Collects the packages and relationships the parsers find, deduplicated and in a stable order. */
export class GraphBuilder {
  private readonly packages = new Map<string, PackageNode>();
  private readonly relationships = new Map<string, PackageEdge>();
  private readonly warnings = new Set<string>();

  /**
   * Adds a package (once) and returns its id. The version of a package installed from a URL is that
   * URL, so it is cleaned here, before it can reach the graph or the API.
   */
  addPackage(rawName: string, rawVersion: string): string {
    const name = stripUrlCredentials(rawName);
    const version = cleanSource(rawVersion);
    const id = packageId(name, version);
    if (!this.packages.has(id)) {
      this.packages.set(id, { id, name, version });
    }
    return id;
  }

  addRelationship(from: string, to: string, type: RelationshipType): void {
    if (from === to) return;

    const key = `${from}\0${to}`;
    const existing = this.relationships.get(key);
    if (!existing || RELATIONSHIP_PRECEDENCE[type] < RELATIONSHIP_PRECEDENCE[existing.type]) {
      this.relationships.set(key, { from, to, type });
    }
  }

  /** Logs a warning once, however many packages trigger it. */
  warn(rawMessage: string): void {
    const message = stripUrlCredentials(rawMessage);
    if (this.warnings.has(message)) return;
    this.warnings.add(message);
    Print.log(message, LogLevel.warn);
  }

  build(): DependencyGraph {
    return sortGraph({ packages: [...this.packages.values()], relationships: [...this.relationships.values()] });
  }
}

/** Sorts packages by id and relationships by parent then child, so the same project always gives the same graph. */
export function sortGraph(graph: DependencyGraph): DependencyGraph {
  const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    packages: [...graph.packages].sort((a, b) => byId(a.id, b.id)),
    relationships: [...graph.relationships].sort((a, b) => byId(a.from, b.from) || byId(a.to, b.to)),
  };
}
