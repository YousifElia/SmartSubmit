import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import {
  applicationFlow,
  applications,
  flowSummary,
  NO_ANSWER_AFTER_DAYS,
  nodeTitle,
  percent,
  scopeName,
  STEP_PHRASE,
  waitLength,
  type ApplicationFlow,
  type FlowEnd,
  type FlowLink,
  type FlowNode,
  type FlowStep,
} from '@/core/jobs/flow';
import type { Job, Settings } from '@/core/types';
import { useSettings } from '@/ui/hooks';
import { Card, Checkbox, cx } from '@/ui/kit';
import { layoutSankey } from '@/ui/sankey';

// The steps darken the further an application got: one hue, checked as an
// ordered ramp on white. The endings stay grey so the way forward stands
// out, apart from an accepted offer; still waiting is the lightest grey.
// Every node has its name and count written beside it, so no color has to
// be told apart on its own.
const STEP_COLORS: Record<FlowStep, string> = {
  applied: '#b6a6ff',
  oa: '#9277fd',
  interviewing: '#7352f7',
  interview2: '#4f2bcc',
  interview3: '#4f2bcc',
  interview4: '#4f2bcc',
  offer: '#372582',
};
const END_COLORS: Record<FlowEnd, string> = {
  accepted: '#059669',
  declined: '#94a3b8',
  waiting: '#cbd5e1',
  rejected: '#64748b',
  ghosted: '#94a3b8',
  withdrawn: '#94a3b8',
};
const colorOf = (node: FlowNode) => (node.kind === 'step' ? STEP_COLORS[node.key as FlowStep] : END_COLORS[node.key as FlowEnd]);

const INK = '#17142b';
const LABEL_INK = '#475569';
const NODE_WIDTH = 12;
const COUNT_GAP = 4;
/** Names are measured at this size, and scaled for a smaller one. */
const FONT_SIZE = 12;
const PLOT_HEIGHT = 260;
/** The widest a tooltip gets. */
const TIP_WIDTH = 260;

/** How names are set beside the nodes: the gap before a name, and the least room after it before the next column. */
interface Size {
  font: number;
  labelGap: number;
  minGap: number;
}
const SIZES: [Size, Size] = [
  { font: 12, labelGap: 6, minGap: 12 },
  // When the names don't fit at full size: a little smaller, and closer together.
  { font: 11, labelGap: 4, minGap: 6 },
];

/** The choices for how long an application waits for a reply before it counts as no answer (0: only once marked). */
const WAITS = [14, 21, 28, 42, 56, 84, 0];

/** The name written beside a node. An accepted offer gets a check mark, so it isn't told by its green alone. */
const nameOf = (node: FlowNode) => (node.key === 'accepted' ? `✓ ${node.label}` : node.label);

let canvas: HTMLCanvasElement | undefined;
function textWidth(text: string, weight: number, family: string): number {
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return text.length * FONT_SIZE * 0.62;
  context.font = `${weight} ${FONT_SIZE}px ${family}`;
  return context.measureText(text).width;
}

/** Of the applications at a node: its share of them all, and how many are waiting there or were taken as no answer. */
function details(node: FlowNode, flow: ApplicationFlow): string[] {
  const lines: string[] = [];
  if (node.id !== 'applied') lines.push(`${percent(node.value, flow.total)} of ${scopeName(flow)}`);
  if (node.kind === 'step' && node.waiting > 0) lines.push(`${node.waiting} still waiting to hear back`);
  if (node.key === 'waiting' && flow.noAnswerAfterDays > 0) lines.push(`Applied in the last ${waitLength(flow.noAnswerAfterDays)}`);
  if (node.overdue > 0) lines.push(`Includes ${node.overdue} with no reply after ${waitLength(flow.noAnswerAfterDays)}`);
  return lines;
}

/** What a node stands for and its numbers, said in one go: "Waiting to hear back: 30 applications, 18% of all applications, applied in the last 4 weeks". */
function describe(node: FlowNode, flow: ApplicationFlow): string {
  const facts = [applications(node.value), ...details(node, flow).map((line) => line.charAt(0).toLowerCase() + line.slice(1))];
  return `${nodeTitle(node)}: ${facts.join(', ')}`;
}

function share(link: FlowLink, source: FlowNode, flow: ApplicationFlow): string {
  return `${percent(link.value, source.value)} of ${source.id === 'applied' ? scopeName(flow) : `those at ${STEP_PHRASE[source.key as FlowStep]}`}`;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

type Pointed = { node: string } | { link: number; x: number; y: number };

function Tooltip({ color, value, title, lines, style }: { color: string; value: string; title: string; lines: string[]; style: CSSProperties }) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 w-max rounded-lg bg-white px-3 py-2 shadow-lg ring-1 ring-slate-200"
      style={{ maxWidth: TIP_WIDTH, ...style }}
    >
      <p className="text-sm font-semibold tabular-nums text-ink">{value}</p>
      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-700">
        <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} />
        {title}
      </p>
      {lines.map((line) => (
        <p key={line} className="mt-0.5 text-xs text-slate-500">
          {line}
        </p>
      ))}
    </div>
  );
}

/** A fade at one edge of the chart, when there's more of it that way. */
function Fade({ side, height }: { side: 'left' | 'right'; height: number }) {
  return (
    <div
      aria-hidden="true"
      data-testid={`flow-more-${side}`}
      className={cx('pointer-events-none absolute top-0 w-8', side === 'left' ? 'left-0' : 'right-0')}
      style={{ height, background: `linear-gradient(to ${side}, rgba(255, 255, 255, 0), #fff)` }}
    />
  );
}

function FlowChart({ flow }: { flow: ApplicationFlow }) {
  const [scroller, available] = useWidth();
  const outer = useRef<HTMLDivElement>(null);
  const [family, setFamily] = useState('');
  const [pointed, setPointed] = useState<Pointed | null>(null);
  // One stop on the Tab key for the whole chart; the arrow keys go from node to node.
  const [current, setCurrent] = useState(0);
  const marks = useRef<(SVGGElement | null)[]>([]);
  const [scrollLeft, setScrollLeft] = useState(0);

  useLayoutEffect(() => {
    if (scroller.current) setFamily(getComputedStyle(scroller.current).fontFamily || 'sans-serif');
  }, [scroller]);

  const labels = useMemo(() => {
    const widths = new Map<string, number>();
    if (family) for (const node of flow.nodes) widths.set(node.id, textWidth(nameOf(node), 400, family) + COUNT_GAP + textWidth(String(node.value), 600, family));
    return widths;
  }, [flow, family]);

  const layout = useMemo(() => {
    if (!available || !family) return null;
    const columns = flow.nodes.reduce((max, n) => Math.max(max, n.column), 0) + 1;
    const left = 1;
    // Each column is as wide as its longest name, so none runs into the next
    // column; the room left over is shared out evenly between them.
    const plan = (size: Size) => {
      const scale = size.font / FONT_SIZE;
      const widest = (column: number) => scale * Math.max(0, ...flow.nodes.filter((n) => n.column === column).map((n) => labels.get(n.id) ?? 0));
      const right = Math.ceil(size.labelGap + widest(columns - 1) + 4);
      const gaps = Array.from({ length: columns - 1 }, (_, c) => NODE_WIDTH + size.labelGap + widest(c) + size.minGap);
      return { size, scale, right, gaps, least: left + gaps.reduce((sum, gap) => sum + gap, 0) + NODE_WIDTH + right };
    };
    const full = plan(SIZES[0]);
    const chosen = full.least <= available ? full : plan(SIZES[1]);
    // Wider than the space only when even the smaller names don't fit: then it scrolls.
    const width = Math.max(available, Math.ceil(chosen.least));
    const spare = columns > 1 ? (width - chosen.least) / (columns - 1) : 0;
    const columnX = [left];
    for (const gap of chosen.gaps) columnX.push(columnX.at(-1)! + gap + spare);
    return {
      width,
      size: chosen.size,
      scale: chosen.scale,
      ...layoutSankey(flow.nodes, flow.links, {
        width,
        height: PLOT_HEIGHT,
        nodeWidth: NODE_WIDTH,
        nodePadding: 18,
        minNodeHeight: 3,
        margin: { top: 8, right: chosen.right, bottom: 8, left },
        columnX,
      }),
    };
  }, [flow, labels, available, family]);

  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const labelWidth = (id: string) => (labels.get(id) ?? 0) * (layout?.scale ?? 1);
  // What's pointed at, unless the numbers changed and it's gone.
  const shown = pointed && ('node' in pointed ? byId.has(pointed.node) : pointed.link < (layout?.links.length ?? 0)) ? pointed : null;
  const lit = (link: FlowLink, i: number) =>
    shown && ('node' in shown ? link.source === shown.node || link.target === shown.node : shown.link === i);

  let tooltip: ReactNode = null;
  if (layout && shown) {
    if ('node' in shown) {
      const placed = layout.nodes.find((p) => p.node.id === shown.node);
      if (placed) {
        const { node } = placed;
        const middle = Math.min(Math.max((placed.y0 + placed.y1) / 2, 30), layout.height - 30);
        const after = placed.x1 + layout.size.labelGap + labelWidth(node.id) + 10 - scrollLeft;
        const style: CSSProperties =
          after + TIP_WIDTH <= available
            ? { left: after, top: middle, transform: 'translateY(-50%)' }
            : { left: Math.max(0, placed.x0 - 10 - scrollLeft), top: middle, transform: 'translate(-100%, -50%)' };
        tooltip = <Tooltip color={colorOf(node)} value={applications(node.value)} title={nodeTitle(node)} lines={details(node, flow)} style={style} />;
      }
    } else {
      const link = layout.links[shown.link]?.link;
      const source = link && byId.get(link.source);
      const target = link && byId.get(link.target);
      if (link && source && target) {
        const style: CSSProperties =
          shown.x + 12 + TIP_WIDTH <= available ? { left: shown.x + 12, top: shown.y + 12 } : { left: shown.x - 12, top: shown.y + 12, transform: 'translateX(-100%)' };
        tooltip = <Tooltip color={colorOf(target)} value={applications(link.value)} title={`${source.label} → ${target.label}`} lines={[share(link, source, flow)]} style={style} />;
      }
    }
  }

  const pointAt = (link: number, event: MouseEvent) => {
    const box = outer.current?.getBoundingClientRect();
    if (box) setPointed({ link, x: event.clientX - box.left, y: event.clientY - box.top });
  };

  const overflowing = layout !== null && layout.width > available + 1;

  return (
    <div ref={outer} className="relative">
      <div
        ref={scroller}
        className="overflow-x-auto"
        onScroll={(e) => {
          setScrollLeft(e.currentTarget.scrollLeft);
          // A node's numbers move with it; a band's stay where the pointer was, so they go.
          setPointed((p) => (p && 'link' in p ? null : p));
        }}
      >
        {layout ? (
          <svg width={layout.width} height={layout.height} className="block" role="group" aria-label={`Where your ${applications(flow.total)} went`} data-testid="application-flow">
            <g aria-hidden="true">
              {layout.links.map((placed, i) => (
                <path
                  key={i}
                  d={placed.path}
                  fill="none"
                  stroke={colorOf(byId.get(placed.link.target)!)}
                  strokeOpacity={shown ? (lit(placed.link, i) ? 0.7 : 0.15) : 0.4}
                  strokeWidth={placed.width}
                  className="transition-[stroke-opacity] duration-150"
                />
              ))}
              {layout.links.map((placed, i) => (
                <path
                  key={`hit-${i}`}
                  d={placed.path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={Math.max(placed.width, 10)}
                  pointerEvents="stroke"
                  onMouseMove={(e) => pointAt(i, e)}
                  onMouseLeave={() => setPointed(null)}
                />
              ))}
            </g>
            {layout.nodes.map((placed, index) => {
              const { node } = placed;
              const middle = (placed.y0 + placed.y1) / 2;
              const height = placed.y1 - placed.y0;
              const name = labelWidth(node.id);
              const { font, labelGap } = layout.size;
              const on = shown !== null && 'node' in shown && shown.node === node.id;
              return (
                <g
                  key={node.id}
                  ref={(element) => {
                    marks.current[index] = element;
                  }}
                  tabIndex={index === Math.min(current, layout.nodes.length - 1) ? 0 : -1}
                  role="img"
                  aria-label={describe(node, flow)}
                  data-node={node.id}
                  className="outline-none"
                  onMouseEnter={() => setPointed({ node: node.id })}
                  onMouseLeave={() => setPointed(null)}
                  onFocus={() => {
                    setCurrent(index);
                    setPointed({ node: node.id });
                  }}
                  onBlur={() => setPointed(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setPointed(null);
                    const last = layout.nodes.length - 1;
                    const to = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: last }[e.key];
                    if (to === undefined) return;
                    e.preventDefault();
                    marks.current[Math.max(0, Math.min(last, to))]?.focus();
                  }}
                >
                  {/* Easier to point at: the node, a little wider and at least 20px tall, and its name. */}
                  <rect x={placed.x0 - 4} y={Math.min(placed.y0, middle - 10)} width={NODE_WIDTH + 8} height={Math.max(height, 20)} fill="transparent" />
                  <rect x={placed.x1} y={middle - 10} width={labelGap + name + 4} height={20} fill="transparent" />
                  {on && <rect x={placed.x0 - 3} y={placed.y0 - 3} width={NODE_WIDTH + 6} height={height + 6} rx={4} fill="none" stroke={INK} strokeWidth={1.5} />}
                  <rect x={placed.x0} y={placed.y0} width={NODE_WIDTH} height={height} rx={2} fill={colorOf(node)} />
                  {/* A band running behind the name passes behind all of it, not between its letters. */}
                  <rect x={placed.x1 + labelGap - 3} y={middle - font / 2 - 2} width={name + 6} height={font + 4} rx={4} fill="#fff" fillOpacity={0.9} />
                  <text
                    x={placed.x1 + labelGap}
                    y={middle}
                    dominantBaseline="central"
                    fontSize={font}
                    stroke="#fff"
                    strokeWidth={3}
                    strokeLinejoin="round"
                    style={{ paintOrder: 'stroke' }}
                  >
                    <tspan fill={LABEL_INK}>{nameOf(node)}</tspan>
                    <tspan dx={COUNT_GAP * layout.scale} fill={INK} fontWeight={600}>
                      {node.value}
                    </tspan>
                  </text>
                </g>
              );
            })}
          </svg>
        ) : (
          <div style={{ height: PLOT_HEIGHT + 16 }} />
        )}
      </div>
      {overflowing && scrollLeft > 1 && <Fade side="left" height={layout.height} />}
      {overflowing && scrollLeft + available < layout.width - 1 && <Fade side="right" height={layout.height} />}
      {tooltip}
    </div>
  );
}

/** The same numbers as the chart, row by row. */
function FlowTable({ flow }: { flow: ApplicationFlow }) {
  const order = new Map(flow.nodes.map((n, i) => [n.id, i]));
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  // From each step: the steps it led to first, then where it stopped.
  const rank = (id: string) => (byId.get(id)!.kind === 'outcome' ? flow.nodes.length : 0) + order.get(id)!;
  const rows: { from: FlowNode; to: string; value: number }[] = [];
  for (const node of flow.nodes) {
    const out = flow.links.filter((l) => l.source === node.id).sort((a, b) => rank(a.target) - rank(b.target));
    for (const link of out) {
      const target = byId.get(link.target)!;
      const to = target.overdue > 0 ? `${target.label} (includes ${target.overdue} with no reply after ${waitLength(flow.noAnswerAfterDays)})` : target.label;
      rows.push({ from: node, to, value: link.value });
    }
    if (node.kind === 'step' && node.waiting > 0) rows.push({ from: node, to: 'Still waiting', value: node.waiting });
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]" data-testid="application-flow-table">
        <caption className="sr-only">Where your {applications(flow.total)} went</caption>
        <thead>
          <tr className="border-b border-slate-200 text-xs text-slate-500">
            <th scope="col" className="py-2 pr-4 font-medium">
              From
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              To
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">
              Applications
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              {flow.scope === 'all' ? 'Of all' : 'Of those that heard back'}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-slate-100 last:border-0">
              <td className="py-1.5 pr-4 text-slate-600">{row.from.label}</td>
              <td className="py-1.5 pr-4 text-ink">{row.to}</td>
              <td className="py-1.5 pr-4 text-right font-medium tabular-nums text-ink">{row.value}</td>
              <td className="py-1.5 text-right tabular-nums text-slate-500">{percent(row.value, flow.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** When no reply makes an application count as no answer: the rule, said under the chart, and the place to change it. */
function NoAnswerAfter({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  const id = useId();
  const choices = WAITS.includes(days) ? WAITS : [days, ...WAITS];
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-500">
      <label htmlFor={id}>With no reply, an application counts as No answer</label>
      <select
        id={id}
        value={String(days)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="rounded-md border-0 bg-white py-0.5 pl-2 pr-7 text-xs font-medium text-ink shadow-sm outline-none ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-brand-600"
      >
        {choices.map((d) => (
          <option key={d} value={d}>
            {d > 0 ? `after ${waitLength(d)}` : 'only once you mark it'}
          </option>
        ))}
      </select>
      <span>and as Waiting until then.</span>
    </p>
  );
}

type ChartSettings = Settings['applications'];

/** How the chart is set up: changed on screen at once, and saved for next time. */
function useChartSettings(): [ChartSettings, (patch: Partial<ChartSettings>) => void] {
  const [settings, update] = useSettings();
  const saved = settings?.applications;
  const [pending, setPending] = useState<Partial<ChartSettings>>({});
  // Once saved (or changed in another tab), what's saved is what shows.
  useEffect(() => setPending({}), [saved]);
  const change = useCallback(
    (patch: Partial<ChartSettings>) => {
      setPending((p) => ({ ...p, ...patch }));
      void update((s) => ({ ...s, applications: { ...s.applications, ...patch } }));
    },
    [update],
  );
  return [{ noAnswerAfterDays: NO_ANSWER_AFTER_DAYS, hideUnanswered: false, ...saved, ...pending }, change];
}

/** "Where your applications went": a Sankey diagram of the jobs applied to, from applying to how each one ended. */
export function ApplicationFlowCard({ jobs }: { jobs: Job[] }) {
  const [{ noAnswerAfterDays: days, hideUnanswered }, change] = useChartSettings();
  const all = useMemo(() => applicationFlow(jobs, { noAnswerAfterDays: days }), [jobs, days]);
  const replied = useMemo(() => applicationFlow(jobs, { noAnswerAfterDays: days, hideUnanswered: true }), [jobs, days]);
  const hiding = hideUnanswered && replied.hidden > 0;
  const flow = hiding ? replied : all;
  const [view, setView] = useState<'chart' | 'table'>('chart');

  const left = replied.hidden === 1 ? 'the one that hasn’t' : `the ${replied.hidden} that haven’t`;
  return (
    <Card
      className="mb-6"
      title="Where your applications went"
      description={all.total > 0 ? `${flowSummary(all)}${hiding ? ` Leaving out ${left} heard back.` : ''}` : undefined}
      actions={
        all.total > 0 && (
          <>
            {replied.hidden > 0 && <Checkbox checked={hiding} onChange={(hideUnanswered) => change({ hideUnanswered })} label="Hide unanswered" />}
            <div className="inline-flex gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Show as">
              {(['chart', 'table'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={cx(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    view === v ? 'bg-white text-brand-700 shadow-sm ring-1 ring-slate-200' : 'text-slate-600 hover:text-ink',
                  )}
                >
                  {v === 'chart' ? 'Chart' : 'Table'}
                </button>
              ))}
            </div>
          </>
        )
      }
    >
      {all.total === 0 ? (
        <p className="text-[13px] text-slate-500">
          Once you’ve applied somewhere, this shows how far each application got: an OA, interviews, an offer, or where it stopped.
        </p>
      ) : flow.total === 0 ? (
        <p className="text-[13px] text-slate-500">None of your applications has heard back yet. Clear “Hide unanswered” to see them all.</p>
      ) : view === 'chart' ? (
        <FlowChart flow={flow} />
      ) : (
        <FlowTable flow={flow} />
      )}
      {all.total > 0 && !hiding && <NoAnswerAfter days={days} onChange={(noAnswerAfterDays) => change({ noAnswerAfterDays })} />}
    </Card>
  );
}
