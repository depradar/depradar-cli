import {
  ComponentType,
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
  RelationshipType,
  ROOT_COMPONENT_ID,
} from '@depradar/schema';
import { LogLevel, Print } from '@/utils/print';
import { stripUrlCredentials } from './utils';

export { ROOT_COMPONENT_ID };

/**
 * When a parent reaches the same child for several reasons (a package listed in both `dependencies`
 * and `devDependencies`, or two workspaces depending on it differently) one edge is kept: the
 * strongest reason the child is installed. Lower wins.
 */
const RELATIONSHIP_PRECEDENCE: Record<RelationshipType, number> = {
  [RelationshipType.BundledDependency]: 0,
  [RelationshipType.Dependency]: 1,
  [RelationshipType.Runtime]: 2,
  [RelationshipType.OptionalDependency]: 3,
  [RelationshipType.PeerDependency]: 4,
  [RelationshipType.DevDependency]: 5,
};

export function componentId(name: string, version: string): string {
  return `${name}@${version}`;
}

/** Collects the components and relationships the parsers find, deduplicated and in a stable order. */
export class GraphBuilder {
  private readonly components = new Map<string, DependencyNode>();
  private readonly relationships = new Map<string, DependencyEdge>();
  private readonly warnings = new Set<string>();

  /**
   * Adds a package (once) and returns its id. The version of a package installed from a URL is that
   * URL, so credentials are removed here, before they can reach the graph or the API.
   */
  addComponent(rawName: string, rawVersion: string): string {
    const name = stripUrlCredentials(rawName);
    const version = stripUrlCredentials(rawVersion);
    const id = componentId(name, version);
    if (!this.components.has(id)) {
      this.components.set(id, { id, name, version, type: ComponentType.Package });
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
    return sortGraph({ components: [...this.components.values()], relationships: [...this.relationships.values()] });
  }
}

/** Sorts components by id and relationships by parent then child, so the same project always gives the same graph. */
export function sortGraph(graph: DependencyGraph): DependencyGraph {
  const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    components: [...graph.components].sort((a, b) => byId(a.id, b.id)),
    relationships: [...graph.relationships].sort((a, b) => byId(a.from, b.from) || byId(a.to, b.to)),
  };
}
