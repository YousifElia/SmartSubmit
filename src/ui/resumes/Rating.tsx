/** SmartSubmit's rating of a resume: the score, what it's made of, and what would raise it. */
import { ArrowRight } from 'lucide-react';
import { ratingTone, type RatingPart, type ResumeRating } from '@/core/resume/rating';
import { Badge, cx } from '../kit';

const BAR = { green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-red-500' };

function Part({ part, before }: { part: RatingPart; before?: RatingPart }) {
  const moved = before && before.score !== part.score ? part.score - before.score : 0;
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="font-medium text-ink">{part.label}</span>
        <span className="tabular-nums text-slate-500">
          {moved !== 0 && <span className={cx('mr-1.5 text-xs font-medium', moved > 0 ? 'text-emerald-700' : 'text-red-700')}>{moved > 0 ? `+${moved}` : moved}</span>}
          {part.score}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
        <div className={cx('h-full rounded-full', BAR[ratingTone(part.score)])} style={{ width: `${part.score}%` }} />
      </div>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">{part.detail}</p>
      {part.fixes.map((fix) => (
        <p key={fix} className="mt-0.5 text-xs leading-relaxed text-slate-700">
          {fix}
        </p>
      ))}
    </li>
  );
}

export function RatingView({ rating, before }: { rating: ResumeRating; before?: ResumeRating | null }) {
  return (
    <div data-testid="rating">
      <div className="flex flex-wrap items-center gap-3">
        {before && before.score !== rating.score && (
          <>
            <span className="text-sm tabular-nums text-slate-500">{before.score}</span>
            <ArrowRight size={15} className="text-slate-400" />
          </>
        )}
        <p className="text-3xl font-semibold tabular-nums text-ink">
          <span data-testid="rating-score">{rating.score}</span>
          <span className="text-base font-normal text-slate-400"> / 100</span>
        </p>
        <Badge tone={ratingTone(rating.score)}>{rating.label}</Badge>
      </div>
      <ul className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {rating.parts.map((part) => (
          <Part key={part.id} part={part} before={before?.parts.find((p) => p.id === part.id)} />
        ))}
      </ul>
      <p className="mt-4 text-xs leading-relaxed text-slate-500">SmartSubmit’s own checks, worked out on your computer. Employers don’t see this score, and none of them use it.</p>
    </div>
  );
}
