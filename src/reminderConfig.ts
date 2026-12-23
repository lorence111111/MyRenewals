/** Central timing policy for local expiry reminders. Adjust these values to tune
 * the product or shorten them while testing on a development build. */
export const REMINDER_CONFIG = {
  defaultReminderDays: [90, 60, 30, 14, 7],
  passportReminderDays: [365, 270, 180, 120, 90, 60, 30, 14, 7],
  licenseReminderDays: [120, 90, 60, 30, 14, 7],
  regulatoryReminderDays: [120, 90, 60, 30, 14, 7],
  pucReminderDays: [30, 14, 7],
  insuranceReminderDays: [30, 14, 7],
  domainReminderDays: [180, 90, 30, 14, 7],
  reminderHour: 20,
  milestoneDays: [60, 30, 21, 14, 7, 1],
  nearDueDays: 30,
  farDueSnoozeDays: [30, 15, 7],
  nearDueSnoozeDays: [1, 7, 15],
  overdueRepeatDays: 7,
  scheduledHorizonDays: 120,
  maxScheduledPerDocument: 12,
  testMode: false,
  testInitialDelaySeconds: 15,
  testRepeatDelaySeconds: 60,
} as const;

export function suggestedReminderDays(title: string) {
  const name = title.toLocaleLowerCase();
  if (name.includes('passport')) return REMINDER_CONFIG.passportReminderDays;
  if (name.includes('puc') || name.includes('pollution under control')) return REMINDER_CONFIG.pucReminderDays;
  if (name.includes('insurance')) return REMINDER_CONFIG.insuranceReminderDays;
  if (name.includes('domain')) return REMINDER_CONFIG.domainReminderDays;
  if (/regulatory|fssai|trade license|factory license|drug license|liquor license|clra|psara|sebi|irdai|rbi intermediary|rera|iec|apeda|spice board|tea board|bis certification|iso certification|pollution control board|fire safety|clearance/.test(name)) return REMINDER_CONFIG.regulatoryReminderDays;
  if (/license|licence|permit|driving|registration certificate|vehicle registration|fitness certificate|operating license/.test(name)) return REMINDER_CONFIG.licenseReminderDays;
  return REMINDER_CONFIG.defaultReminderDays;
}

export type ReminderStatus = 'NO_ACTION' | 'WORKING' | 'RENEWED';
