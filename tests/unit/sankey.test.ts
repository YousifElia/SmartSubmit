import { describe, expect, it } from 'vitest';
import { layoutSankey, type SankeyOptions } from '@/ui/sankey';

const options: SankeyOptions = { width: 600, height: 300, nodeWidth: 10, nodePadding: 20, minNodeHeight: 2, margin: { top: 5, right: 100, bottom: 5, left: 0 } };

// Applications → OA / Rejected / No answer, OA → 1st interview, and
// Applications → 1st interview straight, skipping the OA's column.
const nodes = [
  { id: 'applied', column: 0, value: 100 },
  { id: 'oa', column: 1, value: 20 },
  { id: 'rejected', column: 1, value: 30 },
  { id: 'ghosted', column: 1, value: 40 },
  { id: 'interviewing', column: 2, value: 18 },
];
const links = [
  { source: 'applied', target: 'oa', value: 20 },
  { source: 'applied', target: 'rejected', value: 30 },
  { source: 'applied', target: 'ghosted', value: 40 },
  { source: 'applied', target: 'interviewing', value: 10 },
  { source: 'oa', target: 'interviewing', value: 8 },
];

describe('layoutSankey', () => {
  const layout = layoutSankey(nodes, links, options);
  const at = (id: string) => layout.nodes.find((p) => p.node.id === id)!;
  const band = (source: string, target: string) => layout.links.find((l) => l.link.source === source && l.link.target === target)!;

  it('spaces the columns evenly across the width, leaving the margin for labels', () => {
    expect(at('applied').x0).toBe(0);
    expect(at('interviewing').x1).toBe(500);
    expect(at('oa').x0).toBe(245);
    expect(at('oa').x1 - at('oa').x0).toBe(10);
  });

  it('sizes nodes and bands on one scale, fitting the fullest column in the height', () => {
    // Column 1 holds 100 (the lane passing through, OA, Rejected, No answer) and three gaps.
    const k = (300 - 3 * 20) / 100;
    expect(at('applied').y1 - at('applied').y0).toBeCloseTo(100 * k);
    expect(band('applied', 'rejected').width).toBeCloseTo(30 * k);
    expect(layout.height).toBeCloseTo(5 + 300 + 5);
  });

  it('stacks a column without overlaps, the lane through it first', () => {
    const lane = band('applied', 'interviewing');
    const column = [at('oa'), at('rejected'), at('ghosted')];
    expect(column[0]!.y0).toBeCloseTo(5 + lane.width + 20);
    for (let i = 1; i < column.length; i++) expect(column[i]!.y0).toBeCloseTo(column[i - 1]!.y1 + 20);
  });

  it('starts and ends each band inside its nodes, fanned out in the order of where they go', () => {
    for (const l of layout.links) {
      const from = at(l.link.source);
      const to = at(l.link.target);
      expect(l.y0 - l.width / 2).toBeGreaterThanOrEqual(from.y0 - 1e-9);
      expect(l.y0 + l.width / 2).toBeLessThanOrEqual(from.y1 + 1e-9);
      expect(l.y1 - l.width / 2).toBeGreaterThanOrEqual(to.y0 - 1e-9);
      expect(l.y1 + l.width / 2).toBeLessThanOrEqual(to.y1 + 1e-9);
    }
    const out = ['interviewing', 'oa', 'rejected', 'ghosted'].map((target) => band('applied', target).y0);
    expect(out).toEqual([...out].sort((a, b) => a - b));
    // Into the 1st interview: the band that skipped the OA comes in above the one from it.
    expect(band('applied', 'interviewing').y1).toBeLessThan(band('oa', 'interviewing').y1);
  });

  it('runs a band that skips a column straight through it, above that column’s nodes', () => {
    const lane = band('applied', 'interviewing');
    const middle = 5 + lane.width / 2;
    expect(lane.path).toMatch(/^M10,[\d.]+C/);
    expect(lane.path).toContain(`L255,${Math.round(middle * 10) / 10}C`);
    expect(middle + lane.width / 2).toBeLessThan(at('oa').y0);
    expect(band('oa', 'interviewing').path).not.toContain('L');
  });

  it('keeps a tiny node visible and as tall as the bands that meet it', () => {
    const tiny = layoutSankey(
      [
        { id: 'a', column: 0, value: 1000 },
        { id: 'b', column: 1, value: 997 },
        { id: 'c', column: 1, value: 3 },
        { id: 'd', column: 2, value: 1 },
        { id: 'e', column: 2, value: 1 },
        { id: 'f', column: 2, value: 1 },
      ],
      [
        { source: 'a', target: 'b', value: 997 },
        { source: 'a', target: 'c', value: 3 },
        { source: 'c', target: 'd', value: 1 },
        { source: 'c', target: 'e', value: 1 },
        { source: 'c', target: 'f', value: 1 },
      ],
      options,
    );
    const c = tiny.nodes.find((p) => p.node.id === 'c')!;
    expect(tiny.links.filter((l) => l.link.source === 'c').every((l) => l.width === 1)).toBe(true);
    expect(c.y1 - c.y0).toBeGreaterThanOrEqual(3);
    for (const p of tiny.nodes) expect(p.y1 - p.y0).toBeGreaterThanOrEqual(2);
  });

  it('leaves out empty bands and ones to nodes it doesn’t have', () => {
    const layout = layoutSankey(nodes, [...links, { source: 'applied', target: 'nowhere', value: 3 }, { source: 'oa', target: 'rejected', value: 0 }], options);
    expect(layout.links).toHaveLength(links.length);
  });
});
