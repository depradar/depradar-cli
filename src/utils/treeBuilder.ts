import { PackageEdge, ROOT_PACKAGE_ID } from '@depradar/schema';
import { DependencyGraph } from '@/libs/languages/graphBuilder';

export function buildTreeFromGraph(graph: DependencyGraph): string {
  const lines: string[] = ['root'];
  const edges = graph.relationships.sort((a, b) => a.to.localeCompare(b.to));

  // Calculate minimum depth for each node (distance from root)
  const minDepth = calculateMinDepths(edges);

  lines.push(...buildTree(edges, minDepth));

  return lines.join('\n');
}

function calculateMinDepths(edges: PackageEdge[]): Map<string, number> {
  const depths = new Map<string, number>();
  const queue: { packageId: string; depth: number }[] = [{ packageId: ROOT_PACKAGE_ID, depth: 0 }];
  depths.set(ROOT_PACKAGE_ID, 0);

  while (queue.length > 0) {
    const { packageId, depth } = queue.shift()!;

    // Find all children of this package
    const children = edges.filter((rel) => rel.from === packageId);

    for (const child of children) {
      const currentDepth = depths.get(child.to);
      const newDepth = depth + 1;

      // Only update if we haven't seen this node, or if we found a shorter path
      if (currentDepth === undefined || newDepth < currentDepth) {
        depths.set(child.to, newDepth);
        queue.push({ packageId: child.to, depth: newDepth });
      }
    }
  }

  return depths;
}

function buildTree(
  edges: PackageEdge[],
  minDepth: Map<string, number>,
  packageId: string = ROOT_PACKAGE_ID,
  prefix: string = '',
): string[] {
  const lines: string[] = [];

  // Track which nodes have been expanded (shown with children)
  const expanded = new Set<string>();

  // Use iterative processing with a stack to avoid stack overflow
  type StackItem = {
    packageId: string;
    prefix: string;
    depth: number;
    childrenToProcess: { pkg: PackageEdge; connector: string; nextPrefix: string }[];
    lineIndex: number;
  };

  const stack: StackItem[] = [];

  // Initialize with root
  const rootComponents = edges.filter((rel) => rel.from === packageId);
  if (rootComponents.length > 0) {
    const childrenToProcess = rootComponents
      .map((pkg, i) => {
        const isLast = i === rootComponents.length - 1;
        const connector = isLast ? '└─' : '├─';
        const nextPrefix = isLast ? `${prefix}   ` : `${prefix}│  `;
        return { pkg, connector, nextPrefix };
      })
      .reverse(); // Reverse so we process in correct order when popping from stack

    stack.push({
      packageId,
      prefix,
      depth: 0,
      childrenToProcess,
      lineIndex: lines.length,
    });
  }

  while (stack.length > 0) {
    const current = stack[stack.length - 1];

    if (current.childrenToProcess.length === 0) {
      // Done with this node
      stack.pop();
      continue;
    }

    const { pkg, connector, nextPrefix } = current.childrenToProcess.pop()!;
    const currentDepth = current.depth + 1;

    // Determine if this node should be expanded:
    // - It's at its minimum depth AND hasn't been expanded yet
    const nodeMinDepth = minDepth.get(pkg.to) ?? Infinity;
    const isAtMinDepth = currentDepth === nodeMinDepth;
    const alreadyExpanded = expanded.has(pkg.to);
    const shouldExpand = isAtMinDepth && !alreadyExpanded;

    const dedupedText = shouldExpand ? '' : ' (deduped)';
    const line = `${current.prefix}${connector} ${pkg.to}${dedupedText}`;
    lines.push(line);

    // If not expanding, skip processing children
    if (!shouldExpand) {
      continue;
    }
    expanded.add(pkg.to);

    // Get children of this package
    const children = edges.filter((rel) => rel.from === pkg.to);
    if (children.length > 0) {
      const childrenToProcess = children
        .map((child, i) => {
          const isLast = i === children.length - 1;
          const childConnector = isLast ? '└─' : '├─';
          const childNextPrefix = isLast ? `${nextPrefix}   ` : `${nextPrefix}│  `;
          return { pkg: child, connector: childConnector, nextPrefix: childNextPrefix };
        })
        .reverse(); // Reverse so we process in correct order

      stack.push({
        packageId: pkg.to,
        prefix: nextPrefix,
        depth: currentDepth,
        childrenToProcess,
        lineIndex: lines.length,
      });
    }
  }

  return lines;
}
