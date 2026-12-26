/**
 * The dashboard's way in: paste an email (from a mail app outside the
 * browser, or any email at all), then confirm the update it suggests.
 */
import { useEffect, useState } from 'react';
import { messageFromText, type EmailMessage } from '@/core/jobs/email';
import type { Job } from '@/core/types';
import { EmailUpdate } from '@/ui/email/EmailUpdate';
import { Button, Modal, TextArea } from '@/ui/kit';

export function EmailDialog({ open, onClose, jobs, onOpenJob }: { open: boolean; onClose: () => void; jobs: Job[]; onOpenJob: (job: Job) => void }) {
  const [text, setText] = useState('');
  const [message, setMessage] = useState<EmailMessage | null>(null);
  // The list as it was when the email was read: updating an application
  // shouldn't start the suggestion over.
  const [snapshot, setSnapshot] = useState<Job[]>([]);
  const [done, setDone] = useState(false);

  // Each time it opens, it starts empty: nothing of an earlier email stays.
  useEffect(() => {
    if (!open) return;
    setText('');
    setMessage(null);
    setDone(false);
  }, [open]);

  const read = () => {
    setSnapshot(jobs);
    setMessage(messageFromText(text));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Update from an email"
      footer={
        message ? (
          <>
            {!done && (
              <Button key="back" variant="ghost" onClick={() => setMessage(null)}>
                Back
              </Button>
            )}
            <Button key="close" onClick={onClose}>
              {done ? 'Close' : 'Cancel'}
            </Button>
          </>
        ) : (
          <>
            <Button key="cancel" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button key="read" variant="primary" disabled={text.trim().length < 20} onClick={read}>
              Read email
            </Button>
          </>
        )
      }
    >
      {message ? (
        <EmailUpdate
          message={message}
          jobs={snapshot}
          onUpdated={() => setDone(true)}
          onOpenJob={(job) => {
            onClose();
            onOpenJob(job);
          }}
        />
      ) : (
        <div className="space-y-3">
          <TextArea
            label="The email"
            rows={10}
            value={text}
            onChange={setText}
            placeholder={'From: …\nDate: …\nSubject: …\n\nPaste the whole email here.'}
            hint="Include its From, Date and Subject lines if you can: they help find the application and the day."
          />
          <p className="text-xs leading-relaxed text-slate-500">
            SmartSubmit reads it here, on your computer, and keeps none of it. For an email open in Gmail, Outlook or Yahoo Mail, you can also click
            SmartSubmit’s toolbar button there and choose <span className="font-medium">Update from this email</span>.
          </p>
        </div>
      )}
    </Modal>
  );
}
