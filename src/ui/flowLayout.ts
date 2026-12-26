/**
 * How the chart of where applications went is drawn: its colors, the names
 * beside the nodes, and fitting its columns to the room there is. Shared by
 * the chart on the page and the picture of it the user can save.
 */
import type { ApplicationFlow, FlowEnd, FlowLink, FlowNode, FlowStep } from '@/core/jobs/flow';
import { layoutSankey, type PlacedLink, type PlacedNode } from './sankey';

// The steps darken the further an application got: one hue, checked as an
// ordered ramp on white. The endings stay grey so the way forward stands
// out, apart from an accepted offer; still waiting is the lightest grey.
// Every node has its name and count written beside it, so no color has to
// be told apart on its own.
export const STEP_COLORS: Record<FlowStep, string> = {
  applied: '#b6a6ff',
  oa: '#9277fd',
  screen: '#8264fa',
  interviewing: '#7352f7',
  interview2: '#4f2bcc',
  interview3: '#4f2bcc',
  interview4: '#4f2bcc',
  offer: '#372582',
};
export const END_COLORS: Record<FlowEnd, string> = {
  accepted: '#059669',
  declined: '#94a3b8',
  waiting: '#cbd5e1',
  rejected: '#64748b',
  ghosted: '#94a3b8',
  withdrawn: '#94a3b8',
};
export const colorOf = (node: FlowNode) => (node.kind === 'step' ? STEP_COLORS[node.key as FlowStep] : END_COLORS[node.key as FlowEnd]);

export const INK = '#17142b';
export const LABEL_INK = '#475569';
export const NODE_WIDTH = 12;
export const COUNT_GAP = 4;
/** Names are measured at this size, and scaled for a smaller one. */
export const FONT_SIZE = 12;
export const PLOT_HEIGHT = 260;

/** How names are set beside the nodes: the gap before a name, and the least room after it before the next column. */
export interface Size {
  font: number;
  labelGap: number;
  minGap: number;
}
export const SIZES: readonly Size[] = [
  { font: 12, labelGap: 6, minGap: 12 },
  // When the names don't fit at full size: a little smaller, and closer together.
  { font: 11, labelGap: 4, minGap: 6 },
];

/** The name written beside a node. An accepted offer gets a check mark, so it isn't told by its green alone. */
export const nameOf = (node: FlowNode) => (node.key === 'accepted' ? `✓ ${node.label}` : node.label);

let canvas: HTMLCanvasElement | undefined;
function textWidth(text: string, weight: number, family: string): number {
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return text.length * FONT_SIZE * 0.62;
  context.font = `${weight} ${FONT_SIZE}px ${family}`;
  return context.measureText(text).width;
}

/** How wide each node's name and count are at full size, in a font family. */
export function measureLabels(flow: ApplicationFlow, family: string): Map<string, number> {
  const widths = new Map<string, number>();
  for (const node of flow.nodes) widths.set(node.id, textWidth(nameOf(node), 400, family) + COUNT_GAP + textWidth(String(node.value), 600, family));
  return widths;
}

export interface FlowLayout {
  width: number;
  height: number;
  size: Size;
  /** The names' size against full size. */
  scale: number;
  nodes: PlacedNode<FlowNode>[];
  links: PlacedLink<FlowLink>[];
}

/**
 * The chart laid out in the room there is: each column as wide as its
 * longest name, so none runs into the next, and the room left over shared
 * out evenly between them. Names get smaller (the next of `sizes`) when they
 * don't fit; the chart is wider than the room only when even the smallest
 * don't, and then it has to scroll.
 */
export function planFlow(flow: ApplicationFlow, labels: Map<string, number>, available: number, sizes: readonly Size[] = SIZES): FlowLayout {
  const columns = flow.nodes.reduce((max, n) => Math.max(max, n.column), 0) + 1;
  const left = 1;
  const plan = (size: Size) => {
    const scale = size.font / FONT_SIZE;
    const widest = (column: number) => scale * Math.max(0, ...flow.nodes.filter((n) => n.column === column).map((n) => labels.get(n.id) ?? 0));
    const right = Math.ceil(size.labelGap + widest(columns - 1) + 4);
    const gaps = Array.from({ length: columns - 1 }, (_, c) => NODE_WIDTH + size.labelGap + widest(c) + size.minGap);
    return { size, scale, right, gaps, least: left + gaps.reduce((sum, gap) => sum + gap, 0) + NODE_WIDTH + right };
  };
  const plans = sizes.map(plan);
  const chosen = plans.find((p) => p.least <= available) ?? plans.at(-1)!;
  const width = Math.max(available, Math.ceil(chosen.least));
  const spare = columns > 1 ? (width - chosen.least) / (columns - 1) : 0;
  const columnX = [left];
  for (const gap of chosen.gaps) columnX.push(columnX.at(-1)! + gap + spare);
  const placed = layoutSankey(flow.nodes, flow.links, {
    width,
    height: PLOT_HEIGHT,
    nodeWidth: NODE_WIDTH,
    nodePadding: 18,
    minNodeHeight: 3,
    margin: { top: 8, right: chosen.right, bottom: 8, left },
    columnX,
  });
  return { width, size: chosen.size, scale: chosen.scale, ...placed };
}
