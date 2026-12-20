/**
 * Sankey layout: nodes in columns, sized by value, joined by bands as wide as
 * the flow they carry. A band that skips columns passes through each of them
 * in a lane of its own above that column's nodes, so it never runs across a
 * node. Pure: positions only, no drawing.
 */

export interface SankeyNodeInput {
  id: string;
  /** 0 for the leftmost column. Nodes keep their given order within a column. */
  column: number;
  value: number;
}

export interface SankeyLinkInput {
  source: string;
  target: string;
  value: number;
}

export interface SankeyOptions {
  /** The whole drawing, margins included. */
  width: number;
  /** Room for the tallest column's nodes and the gaps between them. */
  height: number;
  nodeWidth: number;
  /** Gap between the nodes and lanes in a column. */
  nodePadding: number;
  /** So that a node of one still shows. */
  minNodeHeight: number;
  margin: { top: number; right: number; bottom: number; left: number };
  /** Left edge of each column. Spread evenly across the width when left out. */
  columnX?: number[];
}

export interface PlacedNode<N> {
  node: N;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface PlacedLink<L> {
  link: L;
  /** The band's width. */
  width: number;
  /** Middle of the band where it leaves its source, and where it reaches its target. */
  y0: number;
  y1: number;
  /** SVG path along the middle of the band, to be stroked `width` wide. */
  path: string;
}

export interface SankeyLayout<N, L> {
  nodes: PlacedNode<N>[];
  links: PlacedLink<L>[];
  /** Height of the drawing, margins included. */
  height: number;
}

interface Lane {
  link: number;
  column: number;
  value: number;
  y0: number;
  y1: number;
}

const round = (n: number) => Math.round(n * 10) / 10;

export function layoutSankey<N extends SankeyNodeInput, L extends SankeyLinkInput>(nodes: N[], links: L[], options: SankeyOptions): SankeyLayout<N, L> {
  const { nodeWidth, nodePadding, minNodeHeight, margin } = options;
  const byId = new Map(nodes.map((n, i) => [n.id, i]));
  const flows = links.filter((l) => l.value > 0 && byId.has(l.source) && byId.has(l.target));
  const columnOf = (id: string) => nodes[byId.get(id)!]!.column;
  const columns = nodes.reduce((max, n) => Math.max(max, n.column), 0) + 1;
  const step = columns > 1 ? (options.width - margin.left - margin.right - nodeWidth) / (columns - 1) : 0;
  const x = (column: number) => options.columnX?.[column] ?? margin.left + column * step;

  // What each column holds, top to bottom: lanes for bands passing through,
  // then the nodes. Lanes from further left go higher, and of two from the
  // same node, the one going further, so that no two bands cross.
  const lanes: Lane[] = [];
  flows.forEach((l, link) => {
    for (let column = columnOf(l.source) + 1; column < columnOf(l.target); column++) lanes.push({ link, column, value: l.value, y0: 0, y1: 0 });
  });
  const laneOrder = (a: Lane, b: Lane) => {
    const la = flows[a.link]!;
    const lb = flows[b.link]!;
    return (
      columnOf(la.source) - columnOf(lb.source) ||
      byId.get(la.source)! - byId.get(lb.source)! ||
      columnOf(lb.target) - columnOf(la.target) ||
      byId.get(la.target)! - byId.get(lb.target)!
    );
  };

  type Item = { lane: Lane } | { node: number };
  const stacks: Item[][] = Array.from({ length: columns }, () => []);
  for (let c = 0; c < columns; c++) {
    stacks[c]!.push(...lanes.filter((lane) => lane.column === c).sort(laneOrder).map((lane) => ({ lane })));
    nodes.forEach((n, node) => {
      if (n.column === c) stacks[c]!.push({ node });
    });
  }

  // One scale for every column, set by the one with the least room per unit.
  const valueOf = (item: Item) => ('lane' in item ? item.lane.value : nodes[item.node]!.value);
  let k = Infinity;
  for (const stack of stacks) {
    const total = stack.reduce((sum, item) => sum + valueOf(item), 0);
    if (total > 0) k = Math.min(k, (options.height - (stack.length - 1) * nodePadding) / total);
  }
  if (!Number.isFinite(k) || k <= 0) k = 1;
  const bandWidth = (value: number) => Math.max(1, value * k);

  // A node is as tall as its value, and never shorter than the bands that
  // meet it (each band is at least a pixel wide) or than the least height.
  const bands = (side: 'source' | 'target', id: string) => flows.reduce((sum, l) => sum + (l[side] === id ? bandWidth(l.value) : 0), 0);
  const nodeHeight = (n: N) => Math.max(minNodeHeight, n.value * k, bands('source', n.id), bands('target', n.id));

  const placed: PlacedNode<N>[] = nodes.map((node) => ({ node, x0: 0, x1: 0, y0: 0, y1: 0 }));
  let bottom = margin.top;
  stacks.forEach((stack, c) => {
    let y = margin.top;
    for (const item of stack) {
      const height = 'lane' in item ? bandWidth(item.lane.value) : nodeHeight(nodes[item.node]!);
      if ('lane' in item) Object.assign(item.lane, { y0: y, y1: y + height });
      else Object.assign(placed[item.node]!, { x0: x(c), x1: x(c) + nodeWidth, y0: y, y1: y + height });
      y += height + nodePadding;
      bottom = Math.max(bottom, y - nodePadding);
    }
  });

  // Where each band leaves and arrives: stacked in the order of where it goes
  // next (or came from), so bands fan out without crossing.
  const lanesOf = flows.map((_, link) => lanes.filter((lane) => lane.link === link).sort((a, b) => a.column - b.column));
  const nextTop = (link: number) => lanesOf[link]![0]?.y0 ?? placed[byId.get(flows[link]!.target)!]!.y0;
  const previousTop = (link: number) => lanesOf[link]!.at(-1)?.y0 ?? placed[byId.get(flows[link]!.source)!]!.y0;
  const start = new Array<number>(flows.length).fill(0);
  const end = new Array<number>(flows.length).fill(0);
  placed.forEach((p) => {
    const out = flows.map((_, i) => i).filter((i) => flows[i]!.source === p.node.id);
    let y = p.y0;
    for (const i of out.sort((a, b) => nextTop(a) - nextTop(b) || a - b)) {
      start[i] = y + bandWidth(flows[i]!.value) / 2;
      y += bandWidth(flows[i]!.value);
    }
    const into = flows.map((_, i) => i).filter((i) => flows[i]!.target === p.node.id);
    y = p.y0;
    for (const i of into.sort((a, b) => previousTop(a) - previousTop(b) || a - b)) {
      end[i] = y + bandWidth(flows[i]!.value) / 2;
      y += bandWidth(flows[i]!.value);
    }
  });

  const placedLinks: PlacedLink<L>[] = flows.map((link, i) => {
    const width = bandWidth(link.value);
    const from = placed[byId.get(link.source)!]!;
    const to = placed[byId.get(link.target)!]!;
    let px = from.x1;
    let py = start[i]!;
    let path = `M${round(px)},${round(py)}`;
    const curveTo = (nx: number, ny: number) => {
      const mx = (px + nx) / 2;
      path += `C${round(mx)},${round(py)} ${round(mx)},${round(ny)} ${round(nx)},${round(ny)}`;
      px = nx;
      py = ny;
    };
    for (const lane of lanesOf[i]!) {
      const middle = lane.y0 + width / 2;
      curveTo(x(lane.column), middle);
      px = x(lane.column) + nodeWidth;
      path += `L${round(px)},${round(middle)}`;
    }
    curveTo(to.x0, end[i]!);
    return { link, width, y0: start[i]!, y1: end[i]!, path };
  });

  return { nodes: placed, links: placedLinks, height: bottom + margin.bottom };
}
