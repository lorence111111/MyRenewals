import * as Notifications from 'expo-notifications';
import { REMINDER_CONFIG } from './reminderConfig';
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
function addMonths(date: Date, months: number) {
  const result = new Date(date);
  const day = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() + months);
  const last = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, last));
  return result;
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

function plannedDates(document: DocumentRecord) {
  const now = Date.now();
  const expiry = expiryDate(document.expires_on);
  let next = document.snooze_until
    ? new Date(document.snooze_until)
    : addMonths(expiry, -REMINDER_CONFIG.leadMonths);
  if (REMINDER_CONFIG.testMode && !document.snooze_days) {
    next = new Date(now + REMINDER_CONFIG.testInitialDelaySeconds * 1000);
  } else if (next.getTime() < now + 30_000 && expiry.getTime() > now) {
    next = new Date(now + 60_000);
  }
  while (next.getTime() < now && (!REMINDER_CONFIG.testMode || next.getTime() + REMINDER_CONFIG.testRepeatDelaySeconds * 1000 < now)) {
    const remaining = (expiry.getTime() - next.getTime()) / dayMs;
    const gap = remaining <= 0 ? REMINDER_CONFIG.overdueRepeatDays : remaining <= REMINDER_CONFIG.nearDueDays ? REMINDER_CONFIG.nearDueRepeatDays : REMINDER_CONFIG.farDueRepeatDays;
    next = REMINDER_CONFIG.testMode ? new Date(next.getTime() + REMINDER_CONFIG.testRepeatDelaySeconds * 1000) : new Date(next.getTime() + gap * dayMs);
  }
  if (next.getTime() < now) next = new Date(now + 60_000);
  const dates: Date[] = [];
  const horizon = now + REMINDER_CONFIG.scheduledHorizonDays * dayMs;
  for (let index = 0; index < REMINDER_CONFIG.maxScheduledPerDocument && next.getTime() <= horizon; index += 1) {
    dates.push(next);
    let gapDays: number;
    if (next.getTime() >= expiry.getTime()) gapDays = REMINDER_CONFIG.overdueRepeatDays;
    else if ((expiry.getTime() - next.getTime()) / dayMs <= REMINDER_CONFIG.nearDueDays) gapDays = REMINDER_CONFIG.nearDueRepeatDays;
    else gapDays = REMINDER_CONFIG.farDueRepeatDays;
    next = REMINDER_CONFIG.testMode
      ? new Date(next.getTime() + REMINDER_CONFIG.testRepeatDelaySeconds * 1000)
      : new Date(next.getTime() + gapDays * dayMs);
  }
  return dates;
}

export function getNextReminderDate(document: DocumentRecord) {
  if (!document.reminders_enabled || document.reminder_status !== 'NO_ACTION') return null;
  return plannedDates(document)[0] ?? null;
}

export async function rescheduleDocumentReminders(documents: DocumentRecord[]) {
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
          title: 'When is My Renewal',
          body: 'A family document is approaching or past its expiry date.',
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
