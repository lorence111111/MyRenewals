/** Central timing policy for local expiry reminders. Adjust these values to tune
 * the product or shorten them while testing on a development build. */
export const REMINDER_CONFIG = {
  leadMonths: 3,
  nearDueDays: 30,
  farDueSnoozeDays: [30, 15, 7],
  nearDueSnoozeDays: [1, 7, 15],
  farDueRepeatDays: 30,
  nearDueRepeatDays: 7,
  overdueRepeatDays: 7,
  scheduledHorizonDays: 120,
  maxScheduledPerDocument: 6,
  testMode: false,
  testInitialDelaySeconds: 15,
  testRepeatDelaySeconds: 60,
} as const;

export type ReminderStatus = 'NO_ACTION' | 'WORKING' | 'RENEWED';
