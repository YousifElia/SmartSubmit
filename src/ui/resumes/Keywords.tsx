/** A posting's keywords against a resume: the ones it shows, the ones it's missing, and which of those the person has. */
import { Check, Plus } from 'lucide-react';
import type { Keyword } from '@/core/jobs/keywords';
import { Badge, cx } from '../kit';

export function Chips({ keywords, tone }: { keywords: Keyword[]; tone: 'green' | 'neutral' | 'amber' }) {
  return (
    <span className="inline-flex flex-wrap gap-1 align-middle">
      {keywords.map((k) => (
        <Badge key={k.name} tone={tone}>
          {k.name}
        </Badge>
      ))}
    </span>
  );
}

const GROUPS: { label: string; sections: Keyword['section'][] }[] = [
  { label: 'Asked for', sections: ['required'] },
  { label: 'Nice to have', sections: ['preferred'] },
  { label: 'Also mentioned', sections: ['other', 'about'] },
];

/** The missing keywords, by how much the posting wants them. Hard skills can be ticked as ones the person has. */
export function MissingKeywords({ missing, have, onToggle }: { missing: Keyword[]; have?: ReadonlySet<string>; onToggle?: (name: string) => void }) {
  if (missing.length === 0) return null;
  const hard = missing.filter((k) => k.kind === 'hard');
  const soft = missing.filter((k) => k.kind === 'soft');
  return (
    <div className="space-y-2 text-[13px]" data-testid="keywords-missing">
      {GROUPS.map(({ label, sections }) => {
        const group = hard.filter((k) => sections.includes(k.section));
        if (group.length === 0) return null;
        return (
          <div key={label} className="flex flex-wrap items-center gap-1.5">
            <span className="w-28 shrink-0 text-slate-600">{label}</span>
            {onToggle ? (
              group.map((k) => {
                const on = !!have?.has(k.name);
                return (
                  <button
                    key={k.name}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`I have ${k.name}`}
                    onClick={() => onToggle(k.name)}
                    className={cx(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium ring-1 transition-colors',
                      on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-300 hover:ring-brand-400',
                    )}
                  >
                    {on ? <Check size={12} /> : <Plus size={12} className="text-slate-400" />}
                    {k.name}
                  </button>
                );
              })
            ) : (
              <Chips keywords={group} tone="amber" />
            )}
          </div>
        );
      })}
      {soft.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="w-28 shrink-0 text-slate-600">Soft skills</span>
          <Chips keywords={soft} tone="neutral" />
          <span className="text-xs text-slate-500">Show these in what you did, not in a list.</span>
        </div>
      )}
    </div>
  );
}
