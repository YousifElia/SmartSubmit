import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ImageDown } from 'lucide-react';
import {
  applications,
  flowSummary,
  linkId,
  NO_ANSWER_AFTER_DAYS,
  nodeTitle,
  percent,
  samePick,
  scopeName,
  STEP_PHRASE,
  waitLength,
  type ApplicationFlow,
  type FlowLink,
  type FlowNode,
  type FlowPick,
  type FlowStep,
} from '@/core/jobs/flow';
import { rangeLabel, rangeStart, TIME_RANGES } from '@/core/jobs/range';
import type { Settings, TimeRange } from '@/core/types';
import { downloadBlob } from '@/ui/download';
import { colorOf, COUNT_GAP, INK, LABEL_INK, measureLabels, nameOf, NODE_WIDTH, PLOT_HEIGHT, planFlow } from '@/ui/flowLayout';
import { flowImage } from '@/ui/flowImage';
import { useSettings } from '@/ui/hooks';
import { Button, Card, Checkbox, cx } from '@/ui/kit';

/** The widest a tooltip gets. */
const TIP_WIDTH = 260;

/** The choices for how long an application waits for a reply before it counts as no answer (0: only once marked). */
const WAITS = [14, 21, 28, 42, 56, 84, 0];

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

// ───────────────────────────── The chart ─────────────────────────────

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

type Pointed = { node: string; keyboard: boolean } | { link: number; x: number; y: number };

function Tooltip({ color, value, title, lines, hint, style }: { color: string; value: string; title: string; lines: string[]; hint: string; style: CSSProperties }) {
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
      <p className="mt-1.5 border-t border-slate-100 pt-1.5 text-[11px] text-slate-400">{hint}</p>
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

function FlowChart({ flow, pick, onPick }: { flow: ApplicationFlow; pick: FlowPick | null; onPick: (pick: FlowPick) => void }) {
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

  const labels = useMemo(() => (family ? measureLabels(flow, family) : new Map<string, number>()), [flow, family]);
  const layout = useMemo(() => (available && family ? planFlow(flow, labels, available) : null), [flow, labels, available, family]);

  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const labelWidth = (id: string) => (labels.get(id) ?? 0) * (layout?.scale ?? 1);
  // What's pointed at, unless the numbers changed and it's gone.
  const shown = pointed && ('node' in pointed ? byId.has(pointed.node) : pointed.link < (layout?.links.length ?? 0)) ? pointed : null;
  const pickedNode = pick && 'node' in pick ? pick.node : pick && 'waiting' in pick ? pick.waiting : null;
  const pickedLink = pick && 'link' in pick ? pick.link : null;
  // Pointing at something lights it up for a moment; what's picked stays lit.
  const lit = (link: FlowLink, i: number): boolean | null => {
    if (shown) return 'node' in shown ? link.source === shown.node || link.target === shown.node : shown.link === i;
    if (pickedNode) return link.source === pickedNode || link.target === pickedNode;
    if (pickedLink) return linkId(link) === pickedLink;
    return null;
  };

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
        const picked = pick !== null && 'node' in pick && pick.node === node.id;
        const hint = picked
          ? `Listed below. ${shown.keyboard ? 'Press Enter' : 'Click'} to list them all again.`
          : `${shown.keyboard ? 'Press Enter' : 'Click'} to list them below.`;
        tooltip = <Tooltip color={colorOf(node)} value={applications(node.value)} title={nodeTitle(node)} lines={details(node, flow)} hint={hint} style={style} />;
      }
    } else {
      const link = layout.links[shown.link]?.link;
      const source = link && byId.get(link.source);
      const target = link && byId.get(link.target);
      if (link && source && target) {
        const style: CSSProperties =
          shown.x + 12 + TIP_WIDTH <= available ? { left: shown.x + 12, top: shown.y + 12 } : { left: shown.x - 12, top: shown.y + 12, transform: 'translateX(-100%)' };
        const hint = pickedLink === linkId(link) ? 'Listed below. Click to list them all again.' : 'Click to list them below.';
        tooltip = (
          <Tooltip color={colorOf(target)} value={applications(link.value)} title={`${source.label} → ${target.label}`} lines={[share(link, source, flow)]} hint={hint} style={style} />
        );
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
              {layout.links.map((placed, i) => {
                const on = lit(placed.link, i);
                return (
                  <path
                    key={i}
                    d={placed.path}
                    fill="none"
                    stroke={colorOf(byId.get(placed.link.target)!)}
                    strokeOpacity={on === null ? 0.4 : on ? 0.7 : 0.15}
                    strokeWidth={placed.width}
                    className="transition-[stroke-opacity] duration-150"
                  />
                );
              })}
              {layout.links.map((placed, i) => (
                <path
                  key={`hit-${i}`}
                  d={placed.path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={Math.max(placed.width, 10)}
                  pointerEvents="stroke"
                  className="cursor-pointer"
                  data-link={linkId(placed.link)}
                  onMouseMove={(e) => pointAt(i, e)}
                  onMouseLeave={() => setPointed(null)}
                  onClick={() => onPick({ link: linkId(placed.link) })}
                />
              ))}
            </g>
            {layout.nodes.map((placed, index) => {
              const { node } = placed;
              const middle = (placed.y0 + placed.y1) / 2;
              const height = placed.y1 - placed.y0;
              const name = labelWidth(node.id);
              const { font, labelGap } = layout.size;
              const picked = pick !== null && 'node' in pick && pick.node === node.id;
              const ringed = pickedNode === node.id || (shown !== null && 'node' in shown && shown.node === node.id);
              return (
                <g
                  key={node.id}
                  ref={(element) => {
                    marks.current[index] = element;
                  }}
                  tabIndex={index === Math.min(current, layout.nodes.length - 1) ? 0 : -1}
                  role="button"
                  aria-pressed={picked}
                  aria-label={describe(node, flow)}
                  data-node={node.id}
                  className="cursor-pointer outline-none"
                  onMouseEnter={() => setPointed({ node: node.id, keyboard: false })}
                  onMouseLeave={() => setPointed(null)}
                  onClick={() => onPick({ node: node.id })}
                  onFocus={(e) => {
                    setCurrent(index);
                    // A click focuses it too: only a focus from the keyboard shows the keyboard's hint.
                    setPointed({ node: node.id, keyboard: e.currentTarget.matches(':focus-visible') });
                  }}
                  onBlur={() => setPointed(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setPointed(null);
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onPick({ node: node.id });
                      return;
                    }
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
                  {ringed && <rect x={placed.x0 - 3} y={placed.y0 - 3} width={NODE_WIDTH + 6} height={height + 6} rx={4} fill="none" stroke={INK} strokeWidth={1.5} />}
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
                    <tspan fill={LABEL_INK} fontWeight={picked ? 600 : 400}>
                      {nameOf(node)}
                    </tspan>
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

/** The same numbers as the chart, row by row. Each row lists its applications below when picked. */
function FlowTable({ flow, pick, onPick }: { flow: ApplicationFlow; pick: FlowPick | null; onPick: (pick: FlowPick) => void }) {
  const order = new Map(flow.nodes.map((n, i) => [n.id, i]));
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  // From each step: the steps it led to first, then where it stopped.
  const rank = (id: string) => (byId.get(id)!.kind === 'outcome' ? flow.nodes.length : 0) + order.get(id)!;
  const rows: { from: FlowNode; to: string; value: number; pick: FlowPick }[] = [];
  for (const node of flow.nodes) {
    const out = flow.links.filter((l) => l.source === node.id).sort((a, b) => rank(a.target) - rank(b.target));
    for (const link of out) {
      const target = byId.get(link.target)!;
      const to = target.overdue > 0 ? `${target.label} (includes ${target.overdue} with no reply after ${waitLength(flow.noAnswerAfterDays)})` : target.label;
      rows.push({ from: node, to, value: link.value, pick: { link: linkId(link) } });
    }
    if (node.kind === 'step' && node.waiting > 0) rows.push({ from: node, to: 'Still waiting', value: node.waiting, pick: { waiting: node.id } });
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]" data-testid="application-flow-table">
        <caption className="sr-only">Where your {applications(flow.total)} went. Pick a row to list its applications below.</caption>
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
          {rows.map((row, i) => {
            const picked = samePick(pick, row.pick);
            return (
              <tr key={i} className={cx('border-b border-slate-100 last:border-0', picked && 'bg-brand-50')}>
                <td className="py-1.5 pr-4 text-slate-600">{row.from.label}</td>
                <td className="py-1.5 pr-4">
                  <button
                    type="button"
                    aria-pressed={picked}
                    onClick={() => onPick(row.pick)}
                    className="text-left text-ink underline decoration-slate-300 underline-offset-2 hover:decoration-brand-600"
                  >
                    {row.to}
                  </button>
                </td>
                <td className="py-1.5 pr-4 text-right font-medium tabular-nums text-ink">{row.value}</td>
                <td className="py-1.5 text-right tabular-nums text-slate-500">{percent(row.value, flow.total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────────── Settings ─────────────────────────────

export type ChartSettings = Settings['applications'];

const CHART_DEFAULTS: ChartSettings = { noAnswerAfterDays: NO_ANSWER_AFTER_DAYS, hideUnanswered: false, range: 'all', since: null };

/** How the chart is set up: changed on screen at once, and saved for next time. */
export function useChartSettings(): [ChartSettings, (patch: Partial<ChartSettings>) => void] {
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
  return [{ ...CHART_DEFAULTS, ...saved, ...pending }, change];
}

/** When no reply makes an application count as no answer: the rule, said under the chart, and the place to change it. */
function NoAnswerAfter({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  const id = useId();
  const choices = WAITS.includes(days) ? WAITS : [days, ...WAITS];
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-500">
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

const SMALL_SELECT =
  'rounded-lg border-0 bg-white py-1 pl-2.5 pr-8 text-xs font-medium text-ink shadow-sm outline-none ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-brand-600';

/** A day as a date field's value, here: "2026-08-01". */
function dayValue(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Which applications to look at, by when they were sent. */
export function RangePicker({ range, since, onChange }: { range: TimeRange; since: number | null; onChange: (patch: { range?: TimeRange; since?: number | null }) => void }) {
  const now = Date.now();
  return (
    <div className="flex items-center gap-2">
      <select
        aria-label="Applications sent"
        value={range}
        onChange={(e) => {
          const next = e.target.value as TimeRange;
          // A day to start from right away, three months back, to change from there.
          onChange(next === 'since' && since === null ? { range: next, since: rangeStart('3m', null, now) } : { range: next });
        }}
        className={SMALL_SELECT}
      >
        {TIME_RANGES.map((r) => (
          <option key={r} value={r}>
            {rangeLabel(r, now)}
          </option>
        ))}
      </select>
      {range === 'since' && (
        <input
          type="date"
          aria-label="Sent since"
          value={since === null ? '' : dayValue(since)}
          max={dayValue(now)}
          onChange={(e) => {
            const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.target.value);
            if (parts && Number(parts[1]) >= 1970) onChange({ since: new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])).getTime() });
          }}
          className={cx(SMALL_SELECT, 'pr-2.5')}
        />
      )}
    </div>
  );
}

// ───────────────────────────── The card ─────────────────────────────

export interface FlowCardProps {
  /** Every application sent in the range, and the same without those that never heard back. */
  all: ApplicationFlow;
  replied: ApplicationFlow;
  /** Whether those that never heard back are left out. */
  hiding: boolean;
  settings: ChartSettings;
  onChange: (patch: Partial<ChartSettings>) => void;
  /** The range as the end of a sentence: "so far", "in the last 3 months". */
  when: string;
  pick: FlowPick | null;
  onPick: (pick: FlowPick | null) => void;
}

/** "Where your applications went": a Sankey diagram of the jobs applied to, from applying to how each one ended. */
export function ApplicationFlowCard({ all, replied, hiding, settings, onChange, when, pick, onPick }: FlowCardProps) {
  const flow = hiding ? replied : all;
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [saving, setSaving] = useState(false);
  const toggle = (next: FlowPick) => onPick(samePick(pick, next) ? null : next);

  const left = replied.hidden === 1 ? 'the one that hasn’t' : `the ${replied.hidden} that haven’t`;
  const summary = `${flowSummary(all, when)}${hiding ? ` Leaving out ${left} heard back.` : ''}`;
  const anything = all.total > 0 || settings.range !== 'all';

  const save = async () => {
    setSaving(true);
    try {
      const today = new Date();
      const blob = await flowImage(flow, {
        title: 'Where my applications went',
        summary,
        footer: `As of ${today.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}`,
        family: getComputedStyle(document.body).fontFamily || 'sans-serif',
      });
      downloadBlob(blob, `smartsubmit-applications-${dayValue(today.getTime())}.png`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      className="mb-6"
      title="Where your applications went"
      description={anything ? summary : undefined}
      actions={
        anything && (
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <RangePicker range={settings.range} since={settings.since} onChange={onChange} />
            {replied.hidden > 0 && <Checkbox checked={hiding} onChange={(hideUnanswered) => onChange({ hideUnanswered })} label="Hide unanswered" />}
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
          </div>
        )
      }
    >
      {!anything ? (
        <p className="text-[13px] text-slate-500">
          Once you’ve applied somewhere, this shows how far each application got: an OA, interviews, an offer, or where it stopped.
        </p>
      ) : all.total === 0 ? (
        <p className="text-[13px] text-slate-500">No applications were sent in this time. Pick a longer one to see more.</p>
      ) : flow.total === 0 ? (
        <p className="text-[13px] text-slate-500">None of these applications has heard back yet. Clear “Hide unanswered” to see them all.</p>
      ) : view === 'chart' ? (
        <FlowChart flow={flow} pick={pick} onPick={toggle} />
      ) : (
        <FlowTable flow={flow} pick={pick} onPick={toggle} />
      )}
      {flow.total > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {hiding ? <span /> : <NoAnswerAfter days={settings.noAnswerAfterDays} onChange={(noAnswerAfterDays) => onChange({ noAnswerAfterDays })} />}
          <Button size="sm" variant="ghost" icon={<ImageDown size={15} />} busy={saving} onClick={() => void save()} title="A picture of the chart to share. It shows the steps and counts, no companies.">
            Save image
          </Button>
        </div>
      )}
    </Card>
  );
}
