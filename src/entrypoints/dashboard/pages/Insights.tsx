import { useMemo, useState } from 'react';
import { percent } from '@/core/jobs/flow';
import { compare, COMPARISONS, comparisonName, dayCount, FEW, headline, timing, type CompareContext, type Comparison, type GroupPick, type Span } from '@/core/jobs/insights';
import type { Job } from '@/core/types';
import { STEP_COLORS } from '@/ui/flowLayout';
import { Card, cx } from '@/ui/kit';

const HINTS: Record<Comparison, string> = {
  referral: 'None of these has a referral noted yet. On the Referrals page, add who you asked and pick the jobs they could refer you to.',
  resume: 'SmartSubmit notes the resume it attaches when it fills in an application.',
  site: 'These were all sent through the same kind of site.',
  match: 'A job gets a match score when you check your resume against it.',
};

function Rate({ n, of, color, faint, what }: { n: number; of: number; color: string; faint: boolean; what: string }) {
  const share = of ? n / of : 0;
  return (
    <div className={cx('flex items-center justify-end gap-2', faint && 'opacity-50')} title={`${n} of ${of} ${what}`}>
      {/* Drawn from the left, with only the end rounded; any share at all shows. */}
      <span className="relative h-1.5 w-16 overflow-hidden rounded-[2px] bg-slate-100" aria-hidden="true">
        {n > 0 && <span className="absolute inset-y-0 left-0 rounded-r-[2px]" style={{ width: `max(2px, ${share * 100}%)`, background: color }} />}
      </span>
      <span className="w-9 text-right tabular-nums text-ink">{percent(n, of)}</span>
      <span className="sr-only">
        ({n} of {of})
      </span>
    </div>
  );
}

/** "What works": how far applications got, side by side by referral, resume, job site or match score. */
export function WhatWorksCard({
  jobs,
  context,
  when,
  pick,
  onPick,
  className,
}: {
  jobs: Job[];
  context: CompareContext;
  /** The range as the end of a sentence: "so far", "in the last 3 months". */
  when: string;
  pick: GroupPick | null;
  onPick: (pick: GroupPick | null) => void;
  className?: string;
}) {
  const [by, setBy] = useState<Comparison>('referral');
  const groups = useMemo(() => compare(jobs, by, context), [jobs, by, context]);
  const line = headline(groups, by);
  const few = groups.some((g) => g.total < FEW);

  return (
    <Card
      className={className}
      title="What works"
      description={line ?? `How far the applications sent ${when} got, by ${comparisonName(by).toLowerCase()}.`}
      actions={
        <select
          aria-label="Compare by"
          value={by}
          onChange={(e) => setBy(e.target.value as Comparison)}
          className="rounded-lg border-0 bg-white py-1 pl-2.5 pr-8 text-xs font-medium text-ink shadow-sm outline-none ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-brand-600"
        >
          {COMPARISONS.map((c) => (
            <option key={c.value} value={c.value}>
              By {c.label.toLowerCase()}
            </option>
          ))}
        </select>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[13px]" data-testid="what-works">
          <caption className="sr-only">
            How far the applications sent {when} got, by {comparisonName(by).toLowerCase()}. Pick a group to list its applications below.
          </caption>
          <thead>
            <tr className="border-b border-slate-200 text-xs text-slate-500">
              <th scope="col" className="py-2 pr-4 font-medium">
                {comparisonName(by)}
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                Sent
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                Got an OA
              </th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">
                An interview
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                An offer
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const picked = pick?.by === by && pick.group === g.key;
              const faint = g.total < FEW;
              return (
                <tr key={g.key} className={cx('border-b border-slate-100 last:border-0', picked && 'bg-brand-50')}>
                  <th scope="row" className="py-1.5 pr-4 font-normal">
                    <button
                      type="button"
                      aria-pressed={picked}
                      onClick={() => onPick(picked ? null : { by, group: g.key })}
                      className="text-left text-ink underline decoration-slate-300 underline-offset-2 hover:decoration-brand-600"
                    >
                      {g.label}
                    </button>
                  </th>
                  <td className="py-1.5 pr-4 text-right font-medium tabular-nums text-ink">{g.total}</td>
                  <td className="py-1.5 pr-4">
                    <Rate n={g.oa} of={g.total} color={STEP_COLORS.oa} faint={faint} what="got an OA" />
                  </td>
                  <td className="py-1.5 pr-4">
                    <Rate n={g.interview} of={g.total} color={STEP_COLORS.interviewing} faint={faint} what="got an interview" />
                  </td>
                  <td className="py-1.5">
                    <Rate n={g.offer} of={g.total} color={STEP_COLORS.offer} faint={faint} what="got an offer" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-500">
        {groups.length === 1 && `${HINTS[by]} `}
        Pick a group to list its applications below.
        {few && ` Groups of fewer than ${FEW} are faded: a share of so few says little.`}
      </p>
    </Card>
  );
}

/** One typical length of time: what it's from and to, the days, and how many applications it's told from. */
function Duration({ label, span }: { label: string; span: Span }) {
  const detail =
    span.median === null
      ? 'No dates to go by yet'
      : span.count === 1
        ? 'From 1 application'
        : `${span.count} applications${span.longest > span.shortest ? `, ${span.shortest}–${dayCount(span.longest)}` : ''}`;
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-3 py-2.5">
      <p className="text-[13px] text-slate-700">{label}</p>
      <p className={cx('row-span-2 text-right text-lg font-semibold tabular-nums', span.median === null ? 'text-slate-300' : 'text-ink')}>
        {span.median === null ? '–' : dayCount(span.median)}
      </p>
      <p className="text-xs text-slate-500">{detail}</p>
    </li>
  );
}

/** "How long it takes": the typical days to a first reply, and to an offer. */
export function TimingCard({ jobs, when, className }: { jobs: Job[]; when: string; className?: string }) {
  const t = useMemo(() => timing(jobs), [jobs]);
  return (
    <Card className={className} title="How long it takes" description={`Typical days, for the applications sent ${when}.`}>
      <ul className="-my-2.5 divide-y divide-slate-100" data-testid="timing">
        <Duration label="To a first reply" span={t.firstReply} />
        <Duration label="1st interview to offer" span={t.interviewToOffer} />
        <Duration label="Applying to offer" span={t.applyToOffer} />
      </ul>
      <p className="mt-4 text-xs leading-relaxed text-slate-500">
        A first reply is an OA, a recruiter screen, an interview or a rejection. Days are noted as you change a status; correct them in an application’s details.
      </p>
    </Card>
  );
}
