import { DependencyEdge, DependencyGraph } from '@/libs/types';

const rootComponentId = 'root';

export function buildTreeFromGraph(graph: DependencyGraph): string {
  const lines: string[] = [rootComponentId];
  const edges = graph.relationships.sort((a, b) => a.to.localeCompare(b.to));
  lines.push(...buildTree(edges));

  return lines.join('\n');
}

function buildTree(edges: DependencyEdge[], componentId: string = rootComponentId, prefix: string = ''): string[] {
  const lines: string[] = [];
  const components = edges.filter((rel) => rel.from === componentId);
  for (let i = 0; i < components.length; i++) {
    const component = components[i];
    const isLast = i === components.length - 1;
    const connector = isLast ? '└─' : '├─';
    const nextPrefix = isLast ? `${prefix}   ` : `${prefix}│  `;
    lines.push(`${prefix}${connector} ${component.to}`);
    lines.push(...buildTree(edges, component.to, nextPrefix));
  }

  return lines;
}
