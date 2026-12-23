import * as Notifications from 'expo-notifications';
import { REMINDER_CONFIG, suggestedReminderDays } from './reminderConfig';
import type { DocumentRecord } from './localDb';

const CHANNEL = 'expiry-reminders';

export async function configureLocalReminders() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: true,
    }),
  });
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Expiry reminders', importance: Notifications.AndroidImportance.DEFAULT, showBadge: true,
  });
}

export async function requestReminderPermission() {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const result = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: false },
  });
  return result.granted;
}

const dayMs = 24 * 60 * 60 * 1000;
function dateAtLocalNoon(date: Date) {
  const result = new Date(date);
  result.setHours(12, 0, 0, 0);
  return result;
}
function expiryDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

function attentionCount(documents: DocumentRecord[], asOf: Date = new Date()) {
  const reference = dateAtLocalNoon(asOf);
  const today = `${reference.getFullYear()}-${String(reference.getMonth() + 1).padStart(2, '0')}-${String(reference.getDate()).padStart(2, '0')}`;
  return documents.filter((document) => {
    if (!document.reminders_enabled || document.reminder_status !== 'NO_ACTION') return false;
    const expiry = expiryDate(document.expires_on);
    const daysUntilExpiry = Math.ceil((expiry.getTime() - reference.getTime()) / dayMs);
    return document.expires_on < today || daysUntilExpiry <= REMINDER_CONFIG.nearDueDays;
  }).length;
}

export async function syncAttentionBadge(documents: DocumentRecord[]) {
  const count = attentionCount(documents);
  try { await Notifications.setBadgeCountAsync(count); } catch { /* Some launchers do not expose app icon badges. */ }
  return count;
}

function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function plannedDates(document: DocumentRecord) {
  const now = Date.now();
  const expiry = expiryDate(document.expires_on);
  expiry.setHours(REMINDER_CONFIG.reminderHour, 0, 0, 0);
  const snooze = document.snooze_until ? new Date(document.snooze_until).getTime() : NaN;
  const futureSnooze = Number.isFinite(snooze) && snooze > now ? snooze : null;
  if (REMINDER_CONFIG.testMode) {
    const first = futureSnooze ?? now + REMINDER_CONFIG.testInitialDelaySeconds * 1000;
    return Array.from({ length: REMINDER_CONFIG.maxScheduledPerDocument }, (_, index) =>
      new Date(first + index * REMINDER_CONFIG.testRepeatDelaySeconds * 1000));
  }

  const cutoff = futureSnooze ?? now;
  let reminderDays: number[] = [...suggestedReminderDays(document.title)];
  if (document.reminder_plan_days) {
    try {
      const parsed: unknown = JSON.parse(document.reminder_plan_days);
      if (Array.isArray(parsed) && parsed.every((day) => Number.isInteger(day) && day > 0 && day <= 3650)) {
        reminderDays = [...new Set(parsed as number[])].sort((a, b) => b - a);
      }
    } catch { /* Use the app suggested plan if the saved plan is invalid. */ }
  }
  const milestones = reminderDays.map((days) => addDays(expiry, -days))
    .filter((date) => date.getTime() > cutoff);
  const dates: Date[] = futureSnooze ? [new Date(futureSnooze), ...milestones] : milestones;
  // Give a newly added renewal a heads-up if its first milestone has passed.
  // SQLite stores created_at in UTC. The creation-based time prevents repeats
  // when the app reloads later.
  const created = new Date(document.created_at.replace(' ', 'T') + 'Z').getTime();
  const firstMilestone = addDays(expiry, -Math.max(...reminderDays, 0)).getTime();
  if (!document.snooze_until && created >= firstMilestone && created + 60_000 > now) {
    dates.push(new Date(created + 60_000));
  }

  // Anchor overdue reminders to the expiry date, including after a snooze.
  let overdue = addDays(expiry, REMINDER_CONFIG.overdueRepeatDays);
  while (overdue.getTime() <= cutoff) overdue = addDays(overdue, REMINDER_CONFIG.overdueRepeatDays);
  const horizon = now + REMINDER_CONFIG.scheduledHorizonDays * dayMs;
  while (dates.length < REMINDER_CONFIG.maxScheduledPerDocument && overdue.getTime() <= horizon) {
    dates.push(overdue);
    overdue = addDays(overdue, REMINDER_CONFIG.overdueRepeatDays);
  }
  dates.sort((a, b) => a.getTime() - b.getTime());
  // Keep the first reminder even when it lies beyond the scheduling horizon.
  return dates.filter((date, index) => index === 0 || date.getTime() <= horizon)
    .slice(0, REMINDER_CONFIG.maxScheduledPerDocument);
}

export function getNextReminderDate(document: DocumentRecord) {
  if (!document.reminders_enabled || document.reminder_status !== 'NO_ACTION') return null;
  return plannedDates(document)[0] ?? null;
}

// Serialize rebuilds so overlapping app effects cannot each leave a copy
// of the same notification in the OS queue.
let reminderRebuild: Promise<void> = Promise.resolve();

export function rescheduleDocumentReminders(documents: DocumentRecord[]) {
  const next = reminderRebuild.then(() => rebuildDocumentReminders(documents));
  reminderRebuild = next.catch(() => {});
  return next;
}

async function rebuildDocumentReminders(documents: DocumentRecord[]) {
  await syncAttentionBadge(documents);
  const all = await Notifications.getAllScheduledNotificationsAsync();
  const liveIds = new Set(documents.map((document) => document.id));
  for (const scheduled of all) {
    const id = scheduled.content.data?.documentId;
    if (typeof id === 'string' && (!liveIds.has(id) || documents.some((document) => document.id === id && (!document.reminders_enabled || document.reminder_status !== 'NO_ACTION')))) {
      await Notifications.cancelScheduledNotificationAsync(scheduled.identifier);
    }
  }
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) return;
  for (const document of documents) {
    if (!document.reminders_enabled || document.reminder_status !== 'NO_ACTION') continue;
    // Replace this document's queue when app data changes; existing matching
    // notifications are cancelled first to prevent duplicate schedules.
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const item of scheduled) {
      if (item.content.data?.documentId === document.id) await Notifications.cancelScheduledNotificationAsync(item.identifier);
    }
    for (const date of plannedDates(document)) {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'My Renewals',
          body: 'One of your tracked renewals is approaching or past its due date.',
          badge: attentionCount(documents, date),
          data: { documentId: document.id },
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: CHANNEL },
      });
    }
  }
}

export async function cancelDocumentReminders(id: string) {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  for (const item of all) {
    if (item.content.data?.documentId === id) await Notifications.cancelScheduledNotificationAsync(item.identifier);
  }
}
