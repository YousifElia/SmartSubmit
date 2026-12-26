import { describe as group, expect, it } from 'vitest';
import {
  chosen,
  datesIn,
  describe,
  isWebmail,
  matchApplications,
  messageFromText,
  patchFor,
  propose,
  readEmail,
  sentDate,
  withoutQuotes,
  type EmailMessage,
  type EmailReading,
} from '@/core/jobs/email';
import type { Job, JobStatus } from '@/core/types';

const DAY = 86_400_000;
/** Saturday, December 26, 2026, 10 in the morning here. */
const NOW = new Date(2026, 11, 26, 10, 0).getTime();
const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m, d, h, min).getTime();

const email = (body: string, extra: Partial<EmailMessage> = {}): EmailMessage => ({
  subject: '',
  fromName: '',
  fromAddress: '',
  sentAt: NOW,
  body,
  ...extra,
});
const read = (body: string, extra: Partial<EmailMessage> = {}) => readEmail(email(body, extra), NOW);
const kind = (body: string, subject = '') => read(body, { subject }).kind;

let n = 0;
const job = (status: JobStatus, extra: Partial<Job> = {}): Job => ({
  id: `j${++n}`,
  key: `k${n}`,
  site: 'greenhouse',
  url: 'https://job-boards.greenhouse.io/acme/jobs/1',
  title: 'Software Engineer Intern',
  company: 'Acme Robotics',
  location: '',
  description: '',
  blocks: [],
  capturedAt: NOW - 30 * DAY,
  status,
  appliedAt: status === 'saved' || status === 'started' ? null : NOW - 20 * DAY,
  resumeRef: null,
  notes: '',
  score: null,
  ...extra,
});

group('what an email says', () => {
  it('reads the usual rejections', () => {
    const rejections = [
      'After careful consideration, we have decided to move forward with other candidates whose qualifications more closely match our needs.',
      'Unfortunately, we will not be moving forward with your application at this time.',
      'We regret to inform you that we will not be proceeding with your candidacy.',
      'We have decided not to proceed with your application.',
      'The position has been filled.',
      'You have not been selected for the next stage of our process.',
      'After reviewing your application, we are unable to offer you a position at this time.',
      'We’ve decided to pursue other candidates for this role.',
      'Your application is no longer under consideration.',
      'We have made the difficult decision not to move forward.',
      'The team has decided to go in a different direction.',
    ];
    for (const body of rejections) expect(kind(`Hi Sam,\n\nThank you for applying to Acme Robotics. ${body}\n\nBest,\nAcme`), body).toBe('rejection');
  });

  it('shows the sentence that decided it', () => {
    const reading = read(
      'Hi Sam,\n\nThanks for your time. Unfortunately, we have decided not to move forward with your application.\n\nBest of luck.',
    );
    expect(reading.evidence).toBe('Unfortunately, we have decided not to move forward with your application.');
  });

  it('joins a sentence that an email wrapped across lines', () => {
    const reading = read('Unfortunately, we have decided\nnot to move forward with your\napplication.');
    expect(reading.kind).toBe('rejection');
    expect(reading.evidence).toBe('Unfortunately, we have decided not to move forward with your application.');
  });

  it('isn’t fooled by an “unfortunately” that isn’t a rejection', () => {
    const reading = read(
      'Unfortunately, the interviewer is unavailable on Monday, so we would like to reschedule your interview to Wednesday, January 6 at 10:00 AM.',
    );
    expect(reading.kind).toBe('interview');
  });

  it('reads an offer, and a refusal to make one', () => {
    expect(kind('We are delighted to extend you an offer for the Software Engineer Intern position!')).toBe('offer');
    expect(kind('Congratulations! Please find your offer letter attached.')).toBe('offer');
    expect(kind('We are unable to extend an offer at this time.')).toBe('rejection');
  });

  it('reads an online assessment', () => {
    expect(kind('Please complete the HackerRank assessment within 7 days.')).toBe('oa');
    expect(kind('You have been invited to take the CodeSignal General Coding Assessment.')).toBe('oa');
    expect(kind('The next step is a recorded video interview on HireVue.')).toBe('oa');
    expect(kind('As a next step, we’d like you to complete a take-home assignment.')).toBe('oa');
    expect(kind('Here is your online assessment link.', 'Acme Robotics: Online Assessment')).toBe('oa');
  });

  it('reads a recruiter screen', () => {
    expect(kind('I’d love to set up a 30-minute phone screen to learn more about you.')).toBe('screen');
    expect(kind('Are you available for a quick call with our recruiting team this week?', 'Recruiter call')).toBe('screen');
    expect(kind('We would like to schedule a phone interview with you.')).toBe('screen');
  });

  it('reads an interview, and the round it is', () => {
    expect(read('We’d like to invite you to a technical interview with the team.').kind).toBe('interview');
    expect(read('Your technical phone screen is next week.').kind).toBe('interview');
    expect(read('We’re excited to move you forward to the final round.').round).toBe('next');
    expect(read('We would like to invite you to a second round interview.').round).toBe(2);
    expect(read('Next up is your third round, an onsite with the team.').round).toBe(3);
    expect(read('We’d like to invite you to a technical interview.').round).toBe(null);
  });

  it('tells an invitation from a confirmation', () => {
    expect(read('We’d like to invite you to interview with the hiring manager.').invites).toBe(true);
    expect(read('This is a reminder of your interview with the team on Tuesday, January 5 at 2:00 PM.').invites).toBe(false);
    expect(read('Your interview has been rescheduled. We are excited to meet you.').invites).toBe(false);
  });

  it('takes the step it asks for, not one it mentions for later', () => {
    expect(kind('Please complete the HackerRank assessment. Candidates who pass will be invited to a technical interview.')).toBe('oa');
    expect(kind('Thanks for applying! Before we schedule interviews, please complete the coding challenge.')).toBe('oa');
  });

  it('reads a confirmation that the application arrived', () => {
    expect(kind('Thank you for applying to Acme Robotics! We have received your application and our team will review it.')).toBe('received');
    expect(kind('Your application has been submitted successfully.', 'Application received')).toBe('received');
  });

  it('ignores steps and endings it only talks about', () => {
    expect(kind('Thank you for applying! If your qualifications match, a recruiter will reach out to schedule a phone screen.')).toBe('received');
    expect(kind('Thanks for applying. If you are not selected, we will let you know by email.')).toBe('received');
    expect(kind('We received your application. Only candidates selected for interviews will be contacted.')).toBe('received');
    expect(kind('Should you be selected to move forward, we will invite you to complete an online assessment.')).toBe('unknown');
  });

  it('lets a rejection win over a polite opening', () => {
    expect(kind('Thank you for taking the time to interview with us. Unfortunately, we have decided not to move forward.')).toBe('rejection');
    expect(kind('Thank you for completing the HackerRank assessment. We regret to inform you that you were not selected.')).toBe('rejection');
  });

  it('knows when it can’t tell', () => {
    const reading = read('Check out our new blog post about engineering culture at Acme Robotics.');
    expect(reading).toMatchObject({ kind: 'unknown', evidence: '' });
  });
});

group('whole emails', () => {
  const whole = (text: string) => {
    const message = messageFromText(text, NOW);
    return readEmail({ ...message, sentAt: NOW }, NOW);
  };

  it('reads a confirmation that mentions the steps that may follow', () => {
    const reading = whole(`Subject: Thank you for applying!

Dear Sam,

Thank you for your interest in Northwind Freight! We have received your application for the Data Analyst Co-op position (R-10423).

Our talent acquisition team will review your qualifications. If your skills and experience are a match, a member of our recruiting team will contact you to discuss next steps, which may include a phone screen and interviews.`);
    expect(reading).toMatchObject({
      kind: 'received',
      evidence: 'We have received your application for the Data Analyst Co-op position (R-10423).',
    });
  });

  it('reads an assessment invitation and its deadline', () => {
    const reading = whole(`Subject: Lakeshore Data | Online Assessment Invitation

Hi Sam,

Thank you for applying to the Backend Engineer Intern role. As the next step in our process, we'd like to invite you to complete a 90-minute online coding assessment on HackerRank.

Please complete the assessment by Sunday, January 3, 2027 at 11:59 PM PT.`);
    expect(reading.kind).toBe('oa');
    // The sentence in the message, rather than the subject.
    expect(reading.evidence).toMatch(/^As the next step in our process, we'd like to invite you to complete/);
    expect(reading.scheduledAt).toBe(Date.UTC(2027, 0, 4, 7, 59));
  });

  it('reads a recruiter asking to book a call', () => {
    const reading = whole(`Subject: Bluebird Health - Next Steps

Hi Sam,

Thanks for applying to Bluebird Health! I'm a recruiter on the engineering team and I'd love to chat about the Frontend Engineer position. Please use the link below to book a 30-minute call with me.`);
    expect(reading.kind).toBe('screen');
  });

  it('reads the time from the line after the date', () => {
    const reading = whole(`Subject: Interview Confirmation: Acme Robotics - Software Developer

Hi Sam,

Your interview has been scheduled. Details below:

Date: Tuesday, January 5, 2027
Time: 2:00 PM - 3:00 PM Eastern Time (ET)
Format: Video call`);
    expect(reading).toMatchObject({
      kind: 'interview',
      evidence: 'Your interview has been scheduled.',
      hasTime: true,
    });
    expect(reading.scheduledAt).toBe(Date.UTC(2027, 0, 5, 19, 0));
  });

  it('reads a calendar invitation', () => {
    const reading = whole(
      'Subject: Invitation: Interview with Bluebird Health @ Tue Jan 5, 2027 2pm - 3pm (EST) (sam@example.com)\n\nInterview with Bluebird Health',
    );
    expect(reading).toMatchObject({
      kind: 'interview',
      scheduledAt: Date.UTC(2027, 0, 5, 19, 0),
    });
  });

  it('reads an offset from UTC', () => {
    expect(read('Your interview is on January 5, 2027 at 10:00 AM (GMT-05:00).').scheduledAt).toBe(Date.UTC(2027, 0, 5, 15, 0));
  });

  it('doesn’t take “the week of” or a reply-by date as the interview’s day', () => {
    const reading = whole(`Subject: Next steps with Pinecrest Labs

Great news! We'd like to invite you to the final round of interviews: a virtual onsite with coding, system design, and a behavioral interview with the hiring manager. Please send me your availability for the week of January 11, by January 4.`);
    expect(reading).toMatchObject({
      kind: 'interview',
      round: 'next',
      invites: true,
      scheduledAt: null,
    });
  });

  it('ignores job alerts and newsletters', () => {
    expect(
      whole(
        'Subject: 30+ new jobs for "software engineer intern"\n\nAcme Robotics is hiring. Interview tips: how to prepare for a technical interview.',
      ).kind,
    ).toBe('unknown');
  });
});

group('the day a step is booked for', () => {
  it('finds one day and time, in the time zone named', () => {
    const reading = read('Your interview is confirmed for Tuesday, January 5, 2027 at 2:00 PM ET. Please confirm by January 2.');
    expect(reading.scheduledAt).toBe(Date.UTC(2027, 0, 5, 19, 0));
    expect(reading.hasTime).toBe(true);
    expect(read('Interview: January 5 at 2pm PST').scheduledAt).toBe(Date.UTC(2027, 0, 5, 22, 0));
    expect(read('Your interview is on 5 January 2027, 14:00 GMT.').scheduledAt).toBe(Date.UTC(2027, 0, 5, 14, 0));
  });

  it('uses daylight saving time in the summer for ET', () => {
    const july = new Date(2027, 5, 20).getTime();
    const reading = readEmail(email('Your interview: July 6, 2027 at 10:00 AM ET', { sentAt: july }), july);
    expect(reading.scheduledAt).toBe(Date.UTC(2027, 6, 6, 14, 0));
  });

  it('takes a day without a time as noon, here', () => {
    const reading = read('Please complete the HackerRank assessment by January 4.');
    expect(reading.scheduledAt).toBe(local(2027, 0, 4));
    expect(reading.hasTime).toBe(false);
  });

  it('books nothing when it offers several days', () => {
    expect(read('Are you free for an interview on January 5 at 2:00 PM or January 6 at 10:00 AM?').scheduledAt).toBe(null);
  });

  it('prefers the day with a time over a deadline to reply', () => {
    expect(read('Please reply by January 2. Your technical interview: January 5 at 3:30 PM EST.').scheduledAt).toBe(Date.UTC(2027, 0, 5, 20, 30));
  });

  it('takes a weekday with a time as the next one', () => {
    // NOW is a Saturday: Thursday is the 31st.
    expect(read('Does Thursday at 2pm work for a phone screen?').scheduledAt).toBe(local(2026, 11, 31, 14));
    // A weekday alone is a range ("Monday to Friday"), not a day.
    expect(read('Our recruiters are available Monday to Friday for a phone screen.').scheduledAt).toBe(null);
  });

  it('reads the year a date without one means', () => {
    const [soon] = datesIn('January 5', NOW);
    expect(soon!.at).toBe(local(2027, 0, 5));
    const [justBefore] = datesIn('December 22', NOW);
    expect(justBefore!.at).toBe(local(2026, 11, 22));
    const [past] = datesIn('December 30', NOW, 'past');
    expect(past!.at).toBe(local(2025, 11, 30));
  });

  it('skips days that don’t exist and numbers that aren’t times', () => {
    expect(datesIn('February 30', NOW)).toEqual([]);
    const [day] = datesIn('January 5, 2027 3 rounds', NOW);
    expect(day!.hasTime).toBe(false);
  });

  it('reads ISO dates', () => {
    expect(datesIn('on 2027-01-05', NOW)[0]!.at).toBe(local(2027, 0, 5));
  });
});

group('when an email was sent', () => {
  it('reads the dates mail apps show', () => {
    expect(sentDate('Tue, Dec 23, 2025, 3:14 PM', NOW)).toBe(local(2025, 11, 23, 15, 14));
    expect(sentDate('Tue 12/23/2025 3:14 PM', NOW)).toBe(local(2025, 11, 23, 15, 14));
    expect(sentDate('23/12/2025 15:14', NOW)).toBe(local(2025, 11, 23, 15, 14));
    expect(sentDate('Dec 24, 9:02 AM (2 days ago)', NOW)).toBe(local(2026, 11, 24, 9, 2));
    expect(sentDate('no date here', NOW)).toBe(null);
  });
});

group('pasted emails', () => {
  it('reads header lines', () => {
    const message = messageFromText(
      'From: Acme Robotics Recruiting <jobs@acme-robotics.com>\nDate: Tue, Dec 23, 2025 at 3:14 PM\nSubject: Your application\nTo: sam@example.com\n\nHi Sam,\n\nWe received your application.',
      NOW,
    );
    expect(message).toEqual({
      subject: 'Your application',
      fromName: 'Acme Robotics Recruiting',
      fromAddress: 'jobs@acme-robotics.com',
      sentAt: local(2025, 11, 23, 15, 14),
      body: 'Hi Sam,\n\nWe received your application.',
    });
  });

  it('reads Outlook’s header lines', () => {
    const message = messageFromText(
      'From: Jane Park <jane.park@northwind.com>\nSent: Tuesday, December 23, 2025 3:14 PM\nTo: Sam\nSubject: Interview\n\nHello',
      NOW,
    );
    expect(message).toMatchObject({
      subject: 'Interview',
      fromName: 'Jane Park',
      fromAddress: 'jane.park@northwind.com',
      sentAt: local(2025, 11, 23, 15, 14),
      body: 'Hello',
    });
  });

  it('reads a copy from a webmail page', () => {
    const message = messageFromText(
      'Your application to Acme Robotics\nInbox\n\nAcme Robotics <no-reply@us.greenhouse-mail.io>\nTue, Dec 23, 3:14 PM (3 days ago)\nto me\n\nHi Sam,\nThanks for applying.',
      NOW,
    );
    expect(message).toEqual({
      subject: 'Your application to Acme Robotics',
      fromName: 'Acme Robotics',
      fromAddress: 'no-reply@us.greenhouse-mail.io',
      sentAt: local(2026, 11, 23, 15, 14),
      body: 'Hi Sam,\nThanks for applying.',
    });
  });

  it('takes text with no headers as the message', () => {
    expect(messageFromText('  \nWe regret to inform you…', NOW)).toEqual({
      subject: '',
      fromName: '',
      fromAddress: '',
      sentAt: null,
      body: 'We regret to inform you…',
    });
  });

  it('leaves out the earlier emails a reply quotes', () => {
    expect(
      withoutQuotes(
        'Thanks, see you then!\n\nOn Tue, Dec 23, 2025 at 3:14 PM Acme <jobs@acme.com> wrote:\n> Unfortunately, we have decided not to move forward.',
      ),
    ).toBe('Thanks, see you then!');
    expect(withoutQuotes('Sounds good.\n\nFrom: Jane Park <jane@acme.com>\nSent: Tuesday, December 23, 2025 3:14 PM\nSubject: Interview')).toBe(
      'Sounds good.',
    );
    expect(withoutQuotes('Great!\n---------- Forwarded message ---------\nFrom: x')).toBe('Great!');
  });
});

group('which application it is about', () => {
  const acme = job('applied', {
    company: 'Acme Robotics, Inc.',
    title: 'Software Developer',
  });
  const acmeHardware = job('applied', {
    company: 'Acme Robotics',
    title: 'Hardware Engineer',
  });
  const northwind = job('oa', {
    company: 'Northwind Freight',
    title: 'Data Analyst',
  });
  const lakeshore = job('applied', {
    company: 'Lakeshore Data',
    title: 'Backend Engineer Intern',
  });
  const ramp = job('applied', { company: 'Ramp', title: 'Frontend Engineer' });
  const jobs = [acme, acmeHardware, northwind, lakeshore, ramp];
  const ids = (message: EmailMessage) => matchApplications(message, jobs).map((c) => c.job.id);

  it('goes by the company in the sender’s name, and then the job title', () => {
    const message = email('Thank you for your interest in the Software Developer role.', {
      fromName: 'Acme Robotics Recruiting',
      fromAddress: 'no-reply@us.greenhouse-mail.io',
    });
    expect(ids(message)).toEqual([acme.id, acmeHardware.id]);
  });

  it('goes by the sender’s address, but not an application system’s', () => {
    expect(ids(email('Hello', { fromAddress: 'talent@northwind-freight.com' }))).toEqual([northwind.id]);
    expect(ids(email('Hello', { fromAddress: 'recruiting@mail.lakeshoredata.com' }))).toEqual([lakeshore.id]);
    expect(ids(email('Hello', { fromAddress: 'no-reply@hire.lever.co' }))).toEqual([]);
  });

  it('goes by the subject and the text', () => {
    expect(ids(email('Hello', { subject: 'Your application to Lakeshore Data' }))).toEqual([lakeshore.id]);
    expect(ids(email('Thanks for applying to Lakeshore Data.'))).toEqual([lakeshore.id]);
  });

  it('needs the job title too for a short name only in the text', () => {
    expect(ids(email('We are ramping up hiring. Ramp is great.'))).toEqual([]);
    expect(ids(email('Thanks for applying to the Frontend Engineer role at Ramp.'))).toEqual([ramp.id]);
  });

  it('puts an open application before a closed one', () => {
    const closed = job('rejected', {
      company: 'Northwind Freight',
      title: 'Data Analyst',
    });
    const found = matchApplications(email('Hello', { fromName: 'Northwind Freight' }), [closed, northwind]);
    expect(found.map((c) => c.job.id)).toEqual([northwind.id, closed.id]);
  });
});

group('the change it suggests', () => {
  const reading = (kind: EmailReading['kind'], extra: Partial<EmailReading> = {}): EmailReading => ({
    kind,
    evidence: '',
    round: null,
    invites: false,
    scheduledAt: null,
    hasTime: false,
    ...extra,
  });
  const SENT = NOW - DAY;
  const SOON = local(2027, 0, 5, 14);

  it('marks a rejection, on the day it came', () => {
    const j = job('interviewing');
    const proposal = propose(j, reading('rejection'), SENT);
    expect(proposal).toEqual({ type: 'status', status: 'rejected', at: SENT });
    expect(patchFor(j, proposal)).toEqual({
      status: 'rejected',
      endedAt: SENT,
    });
  });

  it('leaves an application that already ended alone, but corrects “No answer”', () => {
    expect(propose(job('withdrawn'), reading('rejection'), SENT)).toMatchObject({ type: 'none' });
    expect(propose(job('rejected'), reading('rejection'), SENT)).toMatchObject({
      type: 'none',
    });
    expect(propose(job('ghosted'), reading('rejection'), SENT)).toMatchObject({
      type: 'status',
      status: 'rejected',
    });
    expect(propose(job('ghosted'), reading('oa'), SENT)).toMatchObject({
      type: 'status',
      status: 'oa',
    });
  });

  it('moves forward to an OA or a screen, booked for the day named', () => {
    const j = job('applied');
    const proposal = propose(j, reading('oa', { scheduledAt: SOON }), SENT);
    expect(proposal).toEqual({ type: 'status', status: 'oa', at: SOON });
    expect(patchFor(j, proposal)).toEqual({
      status: 'oa',
      reached: { oa: SOON },
    });
  });

  it('never moves back: a step it’s past is only noted', () => {
    const j = job('interviewing', { reached: { interviewing: NOW - 5 * DAY } });
    const proposal = propose(j, reading('oa'), SENT);
    expect(proposal).toEqual({ type: 'step', stage: 'oa', at: SENT });
    expect(patchFor(j, proposal)).toEqual({ reached: { oa: SENT } });
    expect(describe(j, proposal, NOW)).toMatch(/^Notes the OA, on .+\. Its status stays “1st interview”\.$/);
  });

  it('notes a step for an application that ended, without reopening it', () => {
    expect(propose(job('rejected'), reading('interview'), SENT)).toEqual({
      type: 'step',
      stage: 'interviewing',
      at: SENT,
    });
  });

  it('dates the application for a step reached before it was marked applied', () => {
    const j = job('saved', { capturedAt: NOW - 10 * DAY });
    expect(patchFor(j, propose(j, reading('screen'), SENT))).toEqual({
      status: 'screen',
      reached: { screen: SENT },
      appliedAt: NOW - 10 * DAY,
    });
    expect(patchFor(j, propose(j, reading('received'), SENT))).toEqual({
      status: 'applied',
      appliedAt: SENT,
    });
    expect(propose(job('applied'), reading('received'), SENT)).toMatchObject({
      type: 'none',
      reason: 'It’s already marked “Applied”.',
    });
  });

  it('starts the interviews at the 1st', () => {
    expect(propose(job('screen'), reading('interview', { scheduledAt: SOON }), SENT)).toEqual({ type: 'status', status: 'interviewing', at: SOON });
  });

  it('moves to the next round when the email says so', () => {
    const j = job('interviewing', {
      reached: { interviewing: NOW - 10 * DAY },
    });
    expect(propose(j, reading('interview', { round: 'next' }), SENT)).toMatchObject({ status: 'interview2' });
    expect(propose(j, reading('interview', { round: 3 }), SENT)).toMatchObject({
      status: 'interview3',
    });
    // An invitation after the last round happened is for another one.
    expect(propose(j, reading('interview', { invites: true }), SENT)).toMatchObject({ status: 'interview2' });
  });

  it('keeps the same round for a confirmation, a reminder or a thank-you', () => {
    const booked = job('interviewing', { reached: { interviewing: SOON } });
    expect(propose(booked, reading('interview', { scheduledAt: SOON }), SENT)).toMatchObject({
      type: 'none',
      reason: 'The 1st interview is already noted for that day.',
    });
    // Moved to another day.
    const moved = local(2027, 0, 7, 10);
    const proposal = propose(booked, reading('interview', { scheduledAt: moved }), SENT);
    expect(proposal).toEqual({
      type: 'step',
      stage: 'interviewing',
      at: moved,
    });
    expect(describe(booked, proposal, NOW)).toMatch(/^Moves the 1st interview to .+\. Its status stays “1st interview”\.$/);
    // "Thanks for interviewing with us": no day, nothing to move.
    const done = job('interviewing', {
      reached: { interviewing: NOW - 3 * DAY },
    });
    expect(propose(done, reading('interview'), SENT)).toMatchObject({
      type: 'none',
      reason: 'The 1st interview is already noted.',
    });
  });

  it('marks an offer', () => {
    const j = job('interview3');
    expect(patchFor(j, propose(j, reading('offer'), SENT))).toEqual({
      status: 'offer',
      reached: { offer: SENT },
    });
    expect(propose(job('accepted'), reading('offer'), SENT)).toMatchObject({
      type: 'none',
    });
  });

  it('suggests nothing when it can’t tell', () => {
    expect(propose(job('applied'), reading('unknown'), SENT)).toMatchObject({
      type: 'none',
    });
  });

  it('describes the change in words', () => {
    const j = job('applied');
    expect(describe(j, { type: 'status', status: 'interviewing', at: SOON }, NOW)).toMatch(/^Moves it to “1st interview”, booked for .+ at .+\.$/);
    expect(describe(j, { type: 'status', status: 'rejected', at: SENT }, NOW)).toMatch(/^Marks it “Rejected”, on [^@]+\.$/);
    // An assessment's day is when it's due.
    expect(describe(j, { type: 'status', status: 'oa', at: SOON }, NOW)).toMatch(/^Moves it to “OA”, due by .+\.$/);
  });
});

group('a change the person picks instead', () => {
  const SENT = NOW - DAY;
  it('moves to the status picked', () => {
    expect(chosen(job('applied'), { type: 'none', reason: '' }, 'oa', SENT)).toEqual({ type: 'status', status: 'oa', at: SENT });
  });

  it('keeps the suggested step when the status stays, with the day picked', () => {
    const j = job('interviewing');
    expect(chosen(j, { type: 'step', stage: 'oa', at: SENT }, 'interviewing', SENT - DAY)).toEqual({ type: 'step', stage: 'oa', at: SENT - DAY });
  });

  it('moves the day of the step it’s at, or changes nothing', () => {
    const j = job('interviewing', { reached: { interviewing: SENT } });
    expect(chosen(j, { type: 'none', reason: '' }, 'interviewing', SENT + 2 * DAY)).toEqual({
      type: 'step',
      stage: 'interviewing',
      at: SENT + 2 * DAY,
    });
    expect(chosen(j, { type: 'none', reason: '' }, 'interviewing', SENT)).toMatchObject({ type: 'none' });
    expect(chosen(job('applied'), { type: 'none', reason: '' }, 'applied', SENT)).toMatchObject({ type: 'none' });
  });
});

group('mail sites', () => {
  it('knows the webmail sites, and nothing else', () => {
    for (const url of [
      'https://mail.google.com/mail/u/0/#inbox/FMfcgzQ',
      'https://outlook.live.com/mail/0/inbox/id/AQ',
      'https://outlook.office.com/mail/',
      'https://outlook.cloud.microsoft/mail/',
      'https://mail.yahoo.com/d/folders/1/messages/2',
      'https://mail.proton.me/u/0/inbox',
      'https://www.icloud.com/mail/',
      'https://webmail.example.org/?_task=mail',
    ]) {
      expect(isWebmail(url), url).toBe(true);
    }
    for (const url of [
      'https://www.google.com/',
      'https://www.icloud.com/photos/',
      'http://mail.google.com/',
      'https://jobs.lever.co/acme',
      'not a url',
    ]) {
      expect(isWebmail(url), url).toBe(false);
    }
  });
});
