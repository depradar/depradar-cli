import { ROOT_PACKAGE_ID } from '@depradar/schema';
import { DependencyGraph } from '@/libs/languages/graphBuilder';

type Row = { id: string; depth: number; prefix: string; isLast: boolean };

export function buildTreeFromGraph(graph: DependencyGraph): string {
  const childrenOf = new Map<string, string[]>();
  for (const { from, to } of [...graph.relationships].sort((a, b) => a.to.localeCompare(b.to))) {
    const children = childrenOf.get(from);
    if (children) children.push(to);
    else childrenOf.set(from, [to]);
  }
  const minDepth = minDepths(childrenOf);

  const lines = ['root'];
  const expanded = new Set<string>();
  // A stack rather than recursion, so a deep graph can't overflow
  const stack: Row[] = [];
  const pushChildren = (id: string, depth: number, prefix: string) => {
    const children = childrenOf.get(id) ?? [];
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ id: children[i], depth, prefix, isLast: i === children.length - 1 });
    }
  };
  pushChildren(ROOT_PACKAGE_ID, 1, '');
  for (let row = stack.pop(); row; row = stack.pop()) {
    const { id, depth, prefix, isLast } = row;
    const expand = depth === minDepth.get(id) && !expanded.has(id);
    lines.push(`${prefix}${isLast ? '└─' : '├─'} ${id}${expand ? '' : ' (deduped)'}`);
    if (!expand) continue;
    expanded.add(id);
    pushChildren(id, depth + 1, `${prefix}${isLast ? '   ' : '│  '}`);
  }
  return lines.join('\n');
}

/** How far each package is from the project. Breadth first, so the first visit is the shortest. */
function minDepths(childrenOf: Map<string, string[]>): Map<string, number> {
  const depths = new Map([[ROOT_PACKAGE_ID, 0]]);
  // A Map visits entries added while it is being iterated
  for (const [id, depth] of depths) {
    for (const child of childrenOf.get(id) ?? []) if (!depths.has(child)) depths.set(child, depth + 1);
  }
  return depths;
}
