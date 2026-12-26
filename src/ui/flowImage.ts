/**
 * A picture of the chart of where applications went, to save and share. It
 * shows the steps and how many reached each, never a company or a job.
 */
import type { ApplicationFlow } from '@/core/jobs/flow';
import { colorOf, COUNT_GAP, INK, LABEL_INK, measureLabels, nameOf, NODE_WIDTH, planFlow, SIZES } from './flowLayout';

const PAD = 32;
const TITLE = 20;
const SUBTITLE = 13;
const LINE = 19;
const MUTED = '#64748b';
/** At twice the size it's laid out at, for sharp text on any screen. */
const SCALE = 2;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/** Words set in lines no wider than `width`. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export interface FlowImageText {
  title: string;
  /** The sentence under the title: how far the applications got. */
  summary: string;
  /** The last line: as of when. */
  footer: string;
  /** The font family the page uses. */
  family: string;
}

/** The chart as a PNG, at full size and at least 960px wide, under a title and the summary. */
export function flowImage(flow: ApplicationFlow, text: FlowImageText): Promise<Blob> {
  const layout = planFlow(flow, measureLabels(flow, text.family), 960, [SIZES[0]!]);
  const width = layout.width + PAD * 2;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('This browser can’t draw the picture.'));
  const font = (weight: number, size: number) => `${weight} ${size}px ${text.family}`;

  ctx.font = font(400, SUBTITLE);
  const summary = wrap(ctx, text.summary, width - PAD * 2);
  const top = PAD + TITLE + 10 + summary.length * LINE + 20;
  const height = top + layout.height + 16 + LINE + PAD;
  canvas.width = width * SCALE;
  canvas.height = height * SCALE;
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK;
  ctx.font = font(600, TITLE);
  ctx.fillText(text.title, PAD, PAD + TITLE);
  ctx.fillStyle = MUTED;
  ctx.font = font(400, SUBTITLE);
  summary.forEach((line, i) => ctx.fillText(line, PAD, PAD + TITLE + 10 + (i + 1) * LINE - 4));

  ctx.save();
  ctx.translate(PAD, top);
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  ctx.globalAlpha = 0.4;
  for (const placed of layout.links) {
    ctx.strokeStyle = colorOf(byId.get(placed.link.target)!);
    ctx.lineWidth = placed.width;
    ctx.stroke(new Path2D(placed.path));
  }
  ctx.globalAlpha = 1;
  const { font: size, labelGap } = layout.size;
  for (const placed of layout.nodes) {
    const { node } = placed;
    const middle = (placed.y0 + placed.y1) / 2;
    ctx.fillStyle = colorOf(node);
    roundRect(ctx, placed.x0, placed.y0, NODE_WIDTH, placed.y1 - placed.y0, 2);
    ctx.fill();

    const name = nameOf(node);
    const count = String(node.value);
    ctx.font = font(400, size);
    const nameWidth = ctx.measureText(name).width;
    ctx.font = font(600, size);
    const countWidth = ctx.measureText(count).width;
    const x = placed.x1 + labelGap;
    // A band running behind the name passes behind all of it.
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = '#fff';
    roundRect(ctx, x - 3, middle - size / 2 - 2, nameWidth + COUNT_GAP + countWidth + 6, size + 4, 4);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.font = font(400, size);
    ctx.strokeText(name, x, middle);
    ctx.fillStyle = LABEL_INK;
    ctx.fillText(name, x, middle);
    ctx.font = font(600, size);
    ctx.strokeText(count, x + nameWidth + COUNT_GAP, middle);
    ctx.fillStyle = INK;
    ctx.fillText(count, x + nameWidth + COUNT_GAP, middle);
  }
  ctx.restore();

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = MUTED;
  ctx.font = font(400, 12);
  ctx.fillText(text.footer, PAD, height - PAD + 4);

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture couldn’t be made.'))), 'image/png'));
}
