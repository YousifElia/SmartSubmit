import { AiSetup, TailorGuide } from '@/ui/ai/AiSetup';
import { Card, PageHeader } from '@/ui/kit';

export function AiPage() {
  return (
    <>
      <PageHeader
        title="AI"
        description="SmartSubmit uses AI only when you ask: to tailor a resume to a job, read a resume’s sections, draft an answer to an open-ended question, or help with a referral request. Autofill never needs it."
      />
      <div className="mb-6">
        <TailorGuide />
      </div>
      <AiSetup />
      <Card className="mt-6" title="What AI is never allowed to do">
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-600">
          <li>Invent anything. Tailoring may reorder, rephrase and trim; every tailored resume is checked against your original, and any role, date, number, skill or award that isn’t in it is taken out before you see the result. The one addition is the missing keywords you tick as ones you have.</li>
          <li>Insert anything without you. Drafted answers wait in the panel until you choose to insert them, and tailored resumes are saved only after you review them.</li>
          <li>Act on claude.ai. SmartSubmit never signs in to or controls Claude; you paste the request and the reply yourself.</li>
        </ul>
      </Card>
    </>
  );
}
