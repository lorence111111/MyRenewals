import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, AppState, Keyboard, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView,
  Image, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import {
  addDocument, addPerson, createOrGetDocumentGroup, createEncryptedBackupDatabase, deleteDocument, deletePerson, restoreEncryptedBackupDatabase, updatePerson, getDocumentAttachment, getNotificationPromptCount, getOwner, initializeLocalStore, listDocumentGroups, listDocuments, listPeople, recordNotificationPrompt, saveOwner, updateDocument,
} from './src/localDb';
import type { DocumentAttachment, DocumentGroup, DocumentRecord, Person } from './src/localDb';
import { setDocumentReminder } from './src/localDb';
import { configureLocalReminders, getNextReminderDate, requestReminderPermission, rescheduleDocumentReminders, syncAttentionBadge } from './src/localReminders';
import { REMINDER_CONFIG, suggestedReminderDays } from './src/reminderConfig';
import { documentAppearance } from './src/documentIcons';
import { DocumentIcon } from './src/DocumentIcon';
import { DOCUMENT_NAME_SUGGESTIONS } from './src/documentNameSuggestions';

const GREEN = '#244f3c';
const INK = '#18261f';
const MUTED = '#78847c';
const PERSON_AVATAR_COLORS = [
  { background: '#E2EEE5', foreground: '#315D49' },
  { background: '#E4EDF5', foreground: '#35556F' },
  { background: '#ECE8F4', foreground: '#57486F' },
  { background: '#F4EBDD', foreground: '#6B5732' },
  { background: '#F5E8E7', foreground: '#75434A' },
  { background: '#E3EFEE', foreground: '#315956' },
];
const RELATIONSHIP_SUGGESTIONS = [
  'Spouse', 'Parent', 'Child', 'Father', 'Mother', 'Son', 'Daughter', 'Brother', 'Sister',
  'Grandfather', 'Grandmother', 'Grandson', 'Granddaughter', 'Uncle', 'Aunt',
  'Nephew', 'Niece', 'Father-in-law', 'Mother-in-law', 'Brother-in-law',
  'Sister-in-law', 'Son-in-law', 'Daughter-in-law',
];
const BADGE_GUIDANCE_KEY = 'renewal-badge-guidance-v1';
const NOTIFICATION_SETTINGS_RESUME_KEY = 'renewal-notification-settings-resume-v1';
const NOTIFICATION_SETTINGS_RESUME_TTL_MS = 10 * 60 * 1000;
const CUSTOM_REMINDER_PRESETS = [
  { key: 'early', label: 'Early planning', days: [365, 270, 180, 120, 90, 60, 30, 14, 7] },
  { key: 'standard', label: 'Standard', days: [120, 90, 60, 30, 14, 7] },
  { key: 'short', label: 'Short notice', days: [30, 14, 7] },
] as const;
function normalizedReminderDays(value: string) {
  return value.split(/[ ,]+/).map(Number).filter((day) => Number.isInteger(day) && day > 0).sort((a, b) => b - a).join(',');
}
type RenewalTab = { key: string; label: string; kind: 'window' | 'all' | 'person' | 'group'; id?: string };
type NotificationSettingsResume = { openedAt: number; selectedTab: string; windowMonths: number };
async function saveNotificationSettingsResume(selectedTab: string, windowMonths: number) {
  try {
    await SecureStore.setItemAsync(NOTIFICATION_SETTINGS_RESUME_KEY, JSON.stringify({ openedAt: Date.now(), selectedTab, windowMonths }));
  } catch {}
}
async function consumeNotificationSettingsResume(): Promise<NotificationSettingsResume | null> {
  try {
    const stored = await SecureStore.getItemAsync(NOTIFICATION_SETTINGS_RESUME_KEY);
    await SecureStore.deleteItemAsync(NOTIFICATION_SETTINGS_RESUME_KEY);
    if (!stored) return null;
    const value = JSON.parse(stored) as Partial<NotificationSettingsResume>;
    const openedAt = Number(value.openedAt);
    const age = Date.now() - openedAt;
    const windowMonths = Number(value.windowMonths);
    if (!Number.isFinite(age) || age < 0 || age > NOTIFICATION_SETTINGS_RESUME_TTL_MS) return null;
    if (typeof value.selectedTab !== 'string' || ![3, 6, 9, 12].includes(windowMonths)) return null;
    return { openedAt, selectedTab: value.selectedTab, windowMonths };
  } catch {
    return null;
  }
}
const today = () => {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
const newId = () => `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
function withinMonths(dateString: string, months: number) {
  const now = new Date();
  const targetMonth = new Date(now.getFullYear(), now.getMonth() + months, 1);
  const lastDay = new Date(targetMonth.getFullYear(), targetMonth.getMonth() + 1, 0).getDate();
  const end = new Date(targetMonth.getFullYear(), targetMonth.getMonth(), Math.min(now.getDate(), lastDay), 23, 59, 59);
  return new Date(`${dateString}T23:59:59`).getTime() <= end.getTime();
}

function withinPastMonths(dateString: string, months: number) {
  const now = new Date();
  const targetMonth = new Date(now.getFullYear(), now.getMonth() - months, 1);
  const lastDay = new Date(targetMonth.getFullYear(), targetMonth.getMonth() + 1, 0).getDate();
  const start = new Date(targetMonth.getFullYear(), targetMonth.getMonth(), Math.min(now.getDate(), lastDay));
  start.setHours(0, 0, 0, 0);
  return new Date(`${dateString}T23:59:59`).getTime() >= start.getTime();
}

function renewalMatchesTab(tab: RenewalTab, renewal: Pick<DocumentRecord, 'person_id' | 'group_id' | 'expires_on'>, windowMonths: number) {
  if (tab.kind === 'all') return true;
  if (tab.kind === 'person') return renewal.person_id === tab.id;
  if (tab.kind === 'group') return renewal.group_id === tab.id;
  return renewal.expires_on < today()
    ? withinPastMonths(renewal.expires_on, 6)
    : withinMonths(renewal.expires_on, windowMonths);
}

function dateLabel(dateString: string) {
  return new Date(`${dateString}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function localizedDateOrder() {
  return new Intl.DateTimeFormat(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' })
    .formatToParts(new Date(2006, 10, 22))
    .filter((part) => part.type === 'day' || part.type === 'month' || part.type === 'year')
    .map((part) => part.type);
}

function formatExpiryDateEntry(isoDate: string) {
  const [year, month, day] = isoDate.split('-');
  const values: Record<string, string> = { year, month, day };
  return localizedDateOrder().map((part) => values[part]).join('-');
}

function parseExpiryDateEntry(value: string) {
  const fields = value.trim().split(/[-/.]/);
  const order = localizedDateOrder();
  if (fields.length !== 3 || fields[order.indexOf('year')]?.length !== 4) return null;
  const values = Object.fromEntries(order.map((part, index) => [part, Number(fields[index])]));
  const { year, month, day } = values;
  if (![year, month, day].every(Number.isInteger)) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function expiryDateEntryPlaceholder() {
  return localizedDateOrder().map((part) => part === 'year' ? 'YYYY' : part === 'month' ? 'MM' : 'DD').join('-');
}

function expiryDateMs(dateString: string) {
  return new Date(`${dateString}T00:00:00`).getTime();
}

function clearStaleAttachmentPreviews() {
  try {
    const cache = new Directory(Paths.cache);
    for (const entry of cache.list()) {
      if (entry instanceof File && entry.name.startsWith('kinkeep-')) {
        try { entry.delete(); } catch {}
      }
    }
  } catch {}
}

async function copyFileContents(source: File, destination: File) {
  const reader = source.readableStream().getReader();
  const writer = destination.writableStream().getWriter();
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      await writer.write(chunk.value);
    }
    await writer.close();
  } catch (error) {
    try { await writer.abort(error); } catch {}
    throw error;
  } finally {
    try { reader.releaseLock(); } catch {}
    try { writer.releaseLock(); } catch {}
  }
}

async function notificationOrBadgeIsOff() {
  const permission = await Notifications.getPermissionsAsync();
  const channel = Platform.OS === 'android'
    ? await Notifications.getNotificationChannelAsync('expiry-reminders')
    : null;
  const badgeDisabled = Platform.OS === 'ios'
    ? permission.ios?.allowsBadge === false
    : Platform.OS === 'android' && channel?.showBadge === false;
  return !permission.granted || badgeDisabled;
}

function NotificationPing({ tone }: { tone: 'expired' | 'due' }) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
      Animated.delay(2500),
      Animated.timing(pulse, { toValue: 0, duration: 1, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [pulse]);
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.75, 2.1] });
  const opacity = pulse.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.35, 0] });
  return <View style={styles.notificationPing} accessibilityLabel={tone === 'expired' ? 'Expired renewal needs attention' : 'Renewal due soon'}><Animated.View style={[styles.notificationPingRing, { backgroundColor: tone === 'expired' ? '#bd5145' : '#be7d1e', opacity, transform: [{ scale }] }]} /><View style={[styles.notificationPingDot, { backgroundColor: tone === 'expired' ? '#bd5145' : '#be7d1e' }]} /></View>;
}

function getTimeGreeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function AppContent() {
  const insets = useSafeAreaInsets();
  const modalScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const referenceFocused = useRef(false);
  const [keyboardExtraSpace, setKeyboardExtraSpace] = useState(0);
  const revealReference = useCallback(() => {
    if (referenceFocused.current) modalScrollRef.current?.scrollToEnd({ animated: true });
  }, []);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      if (!referenceFocused.current) return;
      setKeyboardExtraSpace(event.endCoordinates.height);
      requestAnimationFrame(() => setTimeout(revealReference, 80));
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardExtraSpace(0));
    return () => { shown.remove(); hidden.remove(); };
  }, [revealReference]);
  const attachmentCaptureFlow = useRef<{ pending: boolean } | null>(null);
  const beginAttachmentCapture = () => {
    attachmentCaptureFlow.current = { pending: true };
  };
  const finishAttachmentCapture = () => {
    const flow = attachmentCaptureFlow.current;
    if (!flow) return;
    flow.pending = false;
    if (AppState.currentState === 'active') attachmentCaptureFlow.current = null;
  };
  const attachmentPreviewActive = useRef(false);
  const attachmentPreviewWentToBackground = useRef(false);
  const attachmentPreviewFile = useRef<File | null>(null);
  const attachmentPreviewReleaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleAttachmentPreviewReset = useCallback(() => {
    if (attachmentPreviewReleaseTimer.current) clearTimeout(attachmentPreviewReleaseTimer.current);
    attachmentPreviewReleaseTimer.current = setTimeout(() => {
      attachmentPreviewActive.current = false;
      attachmentPreviewReleaseTimer.current = null;
    }, 5000);
  }, []);
  const [ready, setReady] = useState(false);
  const [timeGreeting, setTimeGreeting] = useState(() => getTimeGreeting());
  const [ownerName, setOwnerName] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [groups, setGroups] = useState<DocumentGroup[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [documentsLoaded, setDocumentsLoaded] = useState(false);
  useEffect(() => {
    const updateGreeting = () => setTimeGreeting(getTimeGreeting());
    const timer = setInterval(updateGreeting, 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') updateGreeting();
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
  const [windowMonths, setWindowMonths] = useState(6);
  const [selectedRenewalTab, setSelectedRenewalTab] = useState('window');
  const notificationSettingsResume = useRef<NotificationSettingsResume | null>(null);
  const renewalTabScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const renewalTabLayouts = useRef(new Map<string, { x: number; width: number }>());
  const renewalTabOffset = useRef(0);
  const [renewalTabViewport, setRenewalTabViewport] = useState(0);
  const [renewalTabBarWidth, setRenewalTabBarWidth] = useState(0);
  const [renewalTabContentWidth, setRenewalTabContentWidth] = useState(0);
  const [tabEdges, setTabEdges] = useState({ left: false, right: false });
  const [showTabHint, setShowTabHint] = useState(false);
  const tabHintVisit = useRef<Promise<boolean> | null>(null);
  const tabHintDismissed = useRef(false);
  const tabOverflow = renewalTabContentWidth > renewalTabBarWidth + 1 && renewalTabBarWidth > 0;
  const updateTabEdges = useCallback((offset: number, viewport: number, content: number) => {
    const left = offset > 2;
    const right = offset + viewport < content - 2;
    setTabEdges((previous) => previous.left === left && previous.right === right ? previous : { left, right });
  }, []);
  useEffect(() => {
    updateTabEdges(renewalTabOffset.current, renewalTabViewport, renewalTabContentWidth);
  }, [renewalTabViewport, renewalTabContentWidth, updateTabEdges]);
  useEffect(() => {
    if (!tabOverflow) return;
    if (!tabHintVisit.current) {
      tabHintVisit.current = (async () => {
        try {
          const key = 'renewal-tabs-hint-visits-v1';
          const stored = await SecureStore.getItemAsync(key);
          const visits = Number(stored || '0') || 0;
          if (visits >= 3) return false;
          await SecureStore.setItemAsync(key, String(visits + 1));
          return true;
        } catch {
          return true;
        }
      })();
    }
    let mounted = true;
    void tabHintVisit.current.then((visible) => {
      if (mounted && !tabHintDismissed.current) setShowTabHint(visible);
    });
    return () => { mounted = false; };
  }, [tabOverflow]);
  const dismissTabHint = () => {
    tabHintDismissed.current = true;
    setShowTabHint(false);
    void SecureStore.setItemAsync('renewal-tabs-hint-visits-v1', '3').catch(() => {});
  };
  const scrollRenewalTabs = (direction: -1 | 1) => {
    dismissTabHint();
    const target = Math.max(0, Math.min(renewalTabContentWidth - renewalTabViewport, renewalTabOffset.current + direction * Math.max(80, renewalTabViewport * 0.7)));
    renewalTabScrollRef.current?.scrollTo({ x: target, animated: true });
  };
  const revealRenewalTab = useCallback((key: string) => {
    const layout = renewalTabLayouts.current.get(key);
    if (!layout || !renewalTabViewport) return;
    const offset = renewalTabOffset.current;
    const padding = 6;
    const left = layout.x - padding;
    const right = layout.x + layout.width + padding;
    const target = layout.width + padding * 2 > renewalTabViewport || left < offset
      ? Math.max(0, left)
      : right > offset + renewalTabViewport ? right - renewalTabViewport : offset;
    if (target !== offset) renewalTabScrollRef.current?.scrollTo({ x: target, animated: true });
  }, [renewalTabViewport]);
  useEffect(() => {
    revealRenewalTab(selectedRenewalTab);
  }, [selectedRenewalTab, revealRenewalTab]);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<'person' | 'document' | 'reminders' | 'reminderSnooze' | 'documentActions' | 'notificationPrompt' | 'backup' | 'settings' | null>(null);
  const [ownerInput, setOwnerInput] = useState('');
  const [personName, setPersonName] = useState('');
  const [editingPersonId, setEditingPersonId] = useState<string | null>(null);
  const [relationship, setRelationship] = useState('Spouse');
  const [showRelationshipSuggestions, setShowRelationshipSuggestions] = useState(false);
  const [docTitle, setDocTitle] = useState('');
  const [customReminderPlan, setCustomReminderPlan] = useState(false);
  const [customReminderDaysText, setCustomReminderDaysText] = useState('30, 14, 7');
  const [showOwnReminderSchedule, setShowOwnReminderSchedule] = useState(false);
  const [showDocumentNameSuggestions, setShowDocumentNameSuggestions] = useState(false);
  const [docPerson, setDocPerson] = useState('');
  const [docGroupId, setDocGroupId] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [showGroupHelp, setShowGroupHelp] = useState(false);
  const [showAdditionalDetails, setShowAdditionalDetails] = useState(false);
  useEffect(() => {
    if (modal !== 'document') setShowGroupHelp(false);
  }, [modal]);
  const [newGroupName, setNewGroupName] = useState('');
  const [docDate, setDocDate] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showYearPicker, setShowYearPicker] = useState(false);
  const [yearRangeStart, setYearRangeStart] = useState(() => new Date().getFullYear() - 10);
  const [calendarMonth, setCalendarMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const [docNumber, setDocNumber] = useState('');
  const [attachment, setAttachment] = useState<DocumentAttachment | null>(null);
  const [editingDocumentId, setEditingDocumentId] = useState<string | null>(null);
  const [removeExistingAttachment, setRemoveExistingAttachment] = useState(false);
  const [pendingNotificationDocId, setPendingNotificationDocId] = useState<string | null>(null);
  const [reminderOpenedFromNotification, setReminderOpenedFromNotification] = useState(false);
  const [reminderDocumentId, setReminderDocumentId] = useState<string | null>(null);
  const [selectedReminderStatus, setSelectedReminderStatus] = useState<'NO_ACTION' | 'WORKING' | 'RENEWED'>('NO_ACTION');
  const [pendingReminderSnoozeDays, setPendingReminderSnoozeDays] = useState<number | null>(null);
  const [pendingReminderSnoozeUntil, setPendingReminderSnoozeUntil] = useState<string | null>(null);
  const [actionDocumentId, setActionDocumentId] = useState<string | null>(null);
  const [notificationPromptNeedsSettings, setNotificationPromptNeedsSettings] = useState(false);
  const [notificationPermissionGranted, setNotificationPermissionGranted] = useState(false);
  const [notificationPromptError, setNotificationPromptError] = useState('');
  const [showBadgeHelp, setShowBadgeHelp] = useState(false);
  const [backupMode, setBackupMode] = useState<'menu' | 'create' | 'restore'>('menu');
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupPassphraseConfirm, setBackupPassphraseConfirm] = useState('');
  const [backupSourceUri, setBackupSourceUri] = useState<string | null>(null);
  const [backupSourceName, setBackupSourceName] = useState('');
  const [backupError, setBackupError] = useState('');
  const notificationPromptChecked = useRef(false);
  const notificationSettingsOpened = useRef(false);
  const notificationPermissionRequestInFlight = useRef(false);
  const notificationPromptReturnToSettings = useRef(false);
  const backupReturnToSettings = useRef(false);

  const refresh = useCallback(async () => {
    const profile = await getOwner();
    if (profile) {
      setOwnerName(profile.owner_name);
      setPeople(await listPeople());
      setGroups(await listDocumentGroups());
      setDocuments(await listDocuments());
      setDocumentsLoaded(true);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        clearStaleAttachmentPreviews();
        await initializeLocalStore();
        const resume = await consumeNotificationSettingsResume();
        notificationSettingsResume.current = resume;
        if (resume) {
          setWindowMonths(resume.windowMonths);
        }
        const profile = await getOwner();
        if (profile) {
          setOwnerName(profile.owner_name);
          setLocked(!resume);
        }
        setReady(true);
      } catch (error) {
        Alert.alert('Could not open My Renewals', error instanceof Error ? error.message : 'The encrypted local store could not be opened.');
      }
    })();
  }, []);

  useEffect(() => {
    void configureLocalReminders();
    const response = Notifications.addNotificationResponseReceivedListener((event) => {
      const id = event.notification.request.content.data?.documentId;
      if (typeof id === 'string') {
        setPendingNotificationDocId(id);
        setLocked(true);
      }
    });
    void Notifications.getLastNotificationResponseAsync().then((event) => {
      const id = event?.notification.request.content.data?.documentId;
      if (typeof id === 'string') { setPendingNotificationDocId(id); setLocked(true); }
    });
    return () => response.remove();
  }, []);

  useEffect(() => {
    if (!documentsLoaded) return;
    void rescheduleDocumentReminders(documents);
  }, [documents, documentsLoaded]);

  useEffect(() => {
    if (!ready || locked || !ownerName || !documentsLoaded || modal !== null || notificationPromptChecked.current) return;
    if (!documents.some((document) => document.reminders_enabled)) return;
    let cancelled = false;
    let completed = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const count = await getNotificationPromptCount();
          if (cancelled) { completed = true; return; }
          if (count >= 2) {
            const guidanceSeen = await SecureStore.getItemAsync(BADGE_GUIDANCE_KEY);
            if (guidanceSeen) {
              notificationPromptChecked.current = true;
              completed = true;
              return;
            }
          }
          const permission = await Notifications.getPermissionsAsync();
          setNotificationPermissionGranted(permission.granted);
          const channel = Platform.OS === 'android'
            ? await Notifications.getNotificationChannelAsync('expiry-reminders')
            : null;
          const badgeDisabled = Platform.OS === 'ios'
            ? permission.ios?.allowsBadge === false
            : Platform.OS === 'android' && channel?.showBadge === false;
          if (cancelled) return;
          notificationPromptChecked.current = true;
          completed = true;
          const guidanceSeen = await SecureStore.getItemAsync(BADGE_GUIDANCE_KEY);
          if (permission.granted && !badgeDisabled) {
            if (guidanceSeen) return;
            await SecureStore.setItemAsync(BADGE_GUIDANCE_KEY, '1');
          } else {
            if (count >= 2) return;
            await recordNotificationPrompt();
          }
          setNotificationPromptNeedsSettings(permission.granted || !permission.canAskAgain);
          setNotificationPromptError('');
          notificationPromptReturnToSettings.current = false;
          setModal('notificationPrompt');
        } catch {
          completed = true;
          notificationPromptChecked.current = false;
        }
      })();
    }, 700);
    return () => {
      clearTimeout(timer);
      cancelled = true;
      if (!completed) notificationPromptChecked.current = false;
    };
  }, [ready, locked, ownerName, documentsLoaded, documents, modal]);

  useEffect(() => {
    if (modal !== 'notificationPrompt') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !notificationSettingsOpened.current) return;
      void (async () => {
        try {
          if (!(await notificationOrBadgeIsOff())) {
            setNotificationPromptError('');
            setModal(notificationPromptReturnToSettings.current ? 'settings' : null);
            notificationPromptReturnToSettings.current = false;
            await rescheduleDocumentReminders(documents);
            void SecureStore.deleteItemAsync(NOTIFICATION_SETTINGS_RESUME_KEY).catch(() => {});
          }
        } finally {
          // Keep the app-state lock handler exempt until it has processed this
          // same active event. Clearing synchronously here can lock the app.
          setTimeout(() => { notificationSettingsOpened.current = false; }, 0);
          void SecureStore.deleteItemAsync(NOTIFICATION_SETTINGS_RESUME_KEY).catch(() => {});
        }
      })();
    });
    return () => subscription.remove();
  }, [modal, documents]);

  useEffect(() => {
    if (!ownerName) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncAttentionBadge(documents);
      // Keep the current app screen available while the user changes
      // notification permissions in Android or iOS Settings.
      if (notificationSettingsOpened.current || notificationPermissionRequestInFlight.current) return;
      const capture = attachmentCaptureFlow.current;
      if (capture) {
        if (!capture.pending && state === 'active') attachmentCaptureFlow.current = null;
        return;
      }
      if (attachmentPreviewActive.current) {
        if (state === 'active') {
          scheduleAttachmentPreviewReset();
          if (attachmentPreviewWentToBackground.current) {
            const previewFile = attachmentPreviewFile.current;
            attachmentPreviewFile.current = null;
            attachmentPreviewWentToBackground.current = false;
            if (previewFile?.exists) { try { previewFile.delete(); } catch {} }
          }
        } else {
          attachmentPreviewWentToBackground.current = true;
          if (attachmentPreviewReleaseTimer.current) {
            clearTimeout(attachmentPreviewReleaseTimer.current);
            attachmentPreviewReleaseTimer.current = null;
          }
        }
        return;
      }
      if (state !== 'active') setLocked(true);
    });
    return () => {
      subscription.remove();
      if (attachmentPreviewReleaseTimer.current) clearTimeout(attachmentPreviewReleaseTimer.current);
    };
  }, [ownerName, scheduleAttachmentPreviewReset, documents]);

  const unlock = async () => {
    setBusy(true);
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock your renewal records',
      cancelLabel: 'Cancel',
      fallbackLabel: 'Use device passcode',
    });
    setBusy(false);
    if (result.success) {
      setLocked(false);
      await refresh();
    } else if (result.error !== 'user_cancel' && result.error !== 'system_cancel') {
      Alert.alert('Could not unlock', 'Use your device security settings to enable a supported screen lock, then try again.');
    }
  };

  const setup = async () => {
    const name = ownerInput.trim();
    if (!name) return Alert.alert('Add your name', 'Enter the name for the device owner profile.');
    await saveOwner(name);
    await addPerson(name, 'Me');
    setOwnerName(name);
    setPeople(await listPeople());
    setGroups([]);
    setDocuments([]);
    setDocumentsLoaded(true);
    setOwnerInput('');
  };

  const createPerson = async () => {
    if (!personName.trim()) return Alert.alert('Name needed', 'Enter a family member’s name.');
    if (relationship.trim().toLowerCase() === 'me' && (!editingPersonId || people.find((person) => person.id === editingPersonId)?.relationship !== 'Me')) {
      return Alert.alert('Choose a relationship', 'The device owner already has the Me relationship.');
    }
    try {
      if (editingPersonId) await updatePerson(editingPersonId, personName, relationship);
      else await addPerson(personName, relationship);
      setPersonName(''); setEditingPersonId(null); setModal(null); await refresh();
      if (editingPersonId) {
        const owner = await getOwner();
        if (owner) setOwnerName(owner.owner_name);
      }
    } catch { Alert.alert('Could not save family member', 'Please try again.'); }
  };

  const editPerson = (person: Person) => {
    setEditingPersonId(person.id);
    setPersonName(person.name);
    setRelationship(person.relationship);
    setModal('person');
  };

  const confirmDeletePerson = (person: Person) => {
    const count = documents.filter((document) => document.person_id === person.id).length;
    Alert.alert('Delete family member?', `Delete ${person.name}${count ? ` and their ${count} renewal(s), including attachments and reminders` : ''}? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void (async () => {
        try { await deletePerson(person.id); await refresh(); }
        catch { Alert.alert('Could not delete family member', 'Please try again.'); }
      })(); } },
    ]);
  };

  const enableNotificationAccess = async () => {
    setNotificationPromptError('');
    try {
      if (notificationPromptNeedsSettings) {
        notificationSettingsOpened.current = true;
        await saveNotificationSettingsResume(selectedRenewalTab, windowMonths);
        await Linking.openSettings();
        return;
      }
      notificationPermissionRequestInFlight.current = true;
      await saveNotificationSettingsResume(selectedRenewalTab, windowMonths);
      let granted: boolean;
      try {
        granted = await requestReminderPermission();
      } finally {
        notificationPermissionRequestInFlight.current = false;
        void SecureStore.deleteItemAsync(NOTIFICATION_SETTINGS_RESUME_KEY).catch(() => {});
      }
      if (!granted) {
        setNotificationPermissionGranted(false);
        setNotificationPromptNeedsSettings(true);
        setNotificationPromptError('Notifications are still off. You can enable them in your device settings.');
        return;
      }
      if (await notificationOrBadgeIsOff()) {
        setNotificationPermissionGranted(true);
        setNotificationPromptNeedsSettings(true);
        setNotificationPromptError('Notifications are on, but badges or other notification settings may still be off. You can review them in device settings.');
        return;
      }
      setNotificationPermissionGranted(true);
      dismissNotificationPrompt();
      await rescheduleDocumentReminders(documents);
    } catch {
      notificationSettingsOpened.current = false;
      void SecureStore.deleteItemAsync(NOTIFICATION_SETTINGS_RESUME_KEY).catch(() => {});
      setNotificationPromptError('Could not open notification settings. You can enable them from your device settings.');
      setNotificationPromptNeedsSettings(true);
    }
  };

  const openNotificationGuidance = async () => {
    try {
      const permission = await Notifications.getPermissionsAsync();
      notificationPromptReturnToSettings.current = modal === 'settings';
      setNotificationPermissionGranted(permission.granted);
      setNotificationPromptNeedsSettings(permission.granted || !permission.canAskAgain);
      setNotificationPromptError('');
      setModal('notificationPrompt');
    } catch {
      Alert.alert('Notification settings', 'Open your device settings and find this app under Notifications.');
    }
  };

  const dismissNotificationPrompt = () => {
    const returnToSettings = notificationPromptReturnToSettings.current;
    notificationPromptReturnToSettings.current = false;
    setModal(returnToSettings ? 'settings' : null);
  };

  const openSettings = () => setModal('settings');

  const openBackupManager = () => {
    backupReturnToSettings.current = modal === 'settings';
    setBackupMode('menu');
    setBackupPassphrase('');
    setBackupPassphraseConfirm('');
    setBackupSourceUri(null);
    setBackupSourceName('');
    setBackupError('');
    setModal('backup');
  };

  const chooseBackupFile = async () => {
    beginAttachmentCapture();
    try {
      const selection = await File.pickFileAsync({ mimeTypes: '*/*' });
      if (selection.canceled || !selection.result) return;
      setBackupSourceUri(selection.result.uri);
      setBackupSourceName(selection.result.name);
      setBackupPassphrase('');
      setBackupError('');
      setBackupMode('restore');
    } catch {
      setBackupError('Could not open the file picker. Try again.');
    } finally {
      finishAttachmentCapture();
    }
  };

  const createBackup = async () => {
    if (backupPassphrase.trim().length < 12) return setBackupError('Use a passphrase with at least 12 non-space characters.');
    if (backupPassphrase !== backupPassphraseConfirm) return setBackupError('The passphrases do not match.');
    const filename = `My-Renewals-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.myrenewalsbackup`;
    const temporaryName = `renewal-backup-${newId()}.db`;
    const temporaryFile = new File(Paths.cache, temporaryName);
    setBusy(true);
    setBackupError('');
    try {
      await createEncryptedBackupDatabase(temporaryName, Paths.cache.uri, backupPassphrase);
      beginAttachmentCapture();
      try {
        const destinationDirectory = await Directory.pickDirectoryAsync();
        const destinationFile = destinationDirectory.createFile(filename, 'application/octet-stream');
        await copyFileContents(temporaryFile, destinationFile);
      } finally {
        finishAttachmentCapture();
      }
      setBackupPassphrase('');
      setBackupPassphraseConfirm('');
      Alert.alert('Backup created', `${filename} was saved. Keep its passphrase somewhere safe; it cannot be recovered if forgotten.`);
      setBackupMode('menu');
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Could not create the backup. Check available storage and try again.');
    } finally {
      if (temporaryFile.exists) { try { temporaryFile.delete(); } catch {} }
      setBusy(false);
    }
  };

  const restoreBackup = () => {
    if (!backupSourceUri) return setBackupError('Choose a backup file first.');
    if (backupPassphrase.length < 12) return setBackupError('Enter the passphrase used when this backup was created.');
    Alert.alert(
      'Replace this device’s renewals?',
      `Restoring “${backupSourceName}” will replace all renewals, family members, groups and attachments currently on this device.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore backup', style: 'destructive', onPress: () => { void (async () => {
          const temporaryName = `renewal-restore-${newId()}.db`;
          const temporaryFile = new File(Paths.cache, temporaryName);
          setBusy(true);
          setBackupError('');
          try {
            await copyFileContents(new File(backupSourceUri), temporaryFile);
            const restored = await restoreEncryptedBackupDatabase(temporaryName, Paths.cache.uri, backupPassphrase);
            const owner = await getOwner();
            if (owner) setOwnerName(owner.owner_name);
            const nextPeople = await listPeople();
            const nextGroups = await listDocumentGroups();
            const nextDocuments = await listDocuments();
            setPeople(nextPeople);
            setGroups(nextGroups);
            setDocuments(nextDocuments);
            setDocumentsLoaded(true);
            setSelectedRenewalTab('window');
            setWindowMonths(6);
            setBackupPassphrase('');
            setBackupSourceUri(null);
            setBackupSourceName('');
            setBackupMode('menu');
            const returnToSettings = backupReturnToSettings.current;
            backupReturnToSettings.current = false;
            setModal(returnToSettings ? 'settings' : null);
            Alert.alert('Backup restored', `${restored.renewalCount} renewals restored for ${restored.ownerName}.`);
          } catch (error) {
            setBackupError(error instanceof Error ? error.message : 'Could not restore this backup. Check the passphrase and try again.');
          } finally {
            if (temporaryFile.exists) { try { temporaryFile.delete(); } catch {} }
            setBusy(false);
          }
        })(); } },
      ],
    );
  };

  const prepareAttachment = async (uri: string, name: string, mimeType: string, knownSize?: number | null, removeSource = false) => {
    let source: File | null = null;
    try {
      source = new File(uri);
      const size = knownSize ?? source.size ?? 0;
      if (!size) throw new Error('The selected file is empty or could not be read.');
      if (size > 15 * 1024 * 1024) throw new Error('Attachments must be 15 MB or smaller.');
      const bytes = new Uint8Array(await source.arrayBuffer());
      if (removeSource) { try { source.delete(); } catch {} }
      setRemoveExistingAttachment(false);
      setAttachment({ name, mimeType, size: bytes.byteLength, bytes });
    } catch (error) {
      if (removeSource && source?.exists) { try { source.delete(); } catch {} }
      Alert.alert('Could not attach file', error instanceof Error ? error.message : 'Choose a different file and try again.');
    }
  };

  const chooseAttachmentFile = async () => {
    beginAttachmentCapture();
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true });
      if (!result.canceled) {
        const file = result.assets[0];
        const lowerName = file.name.toLowerCase();
        const inferredImageType = lowerName.endsWith('.png') ? 'image/png' : lowerName.endsWith('.webp') ? 'image/webp' : lowerName.endsWith('.gif') ? 'image/gif' : lowerName.endsWith('.heic') || lowerName.endsWith('.heif') ? 'image/heic' : 'image/jpeg';
      const mimeType = file.mimeType?.startsWith('image/') || file.mimeType === 'application/pdf' ? file.mimeType : lowerName.endsWith('.pdf') ? 'application/pdf' : /\.(jpg|jpeg|png|gif|webp|heic|heif)$/.test(lowerName) ? inferredImageType : file.mimeType || 'application/octet-stream';
        if (mimeType !== 'application/pdf' && !mimeType.startsWith('image/')) {
          return Alert.alert('Unsupported file', 'Choose a PDF or an image of the document.');
        }
        await prepareAttachment(file.uri, file.name, mimeType, file.size, true);
      }
    } catch {
      Alert.alert('Could not open files', 'Try again or choose a different PDF or photo.');
    } finally {
      finishAttachmentCapture();
    }
  };
  const takePhoto = async () => {
    beginAttachmentCapture();
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Camera permission needed', 'Allow My Renewals to use the camera to photograph a document.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ quality: 0.9 });
      if (!result.canceled) {
        const photo = result.assets[0];
        await prepareAttachment(photo.uri, photo.fileName || `document-photo-${Date.now()}.jpg`, photo.mimeType || 'image/jpeg', photo.fileSize, true);
      }
    } catch {
      Alert.alert('Could not open camera', 'Try again or choose a photo from your library.');
    } finally {
      finishAttachmentCapture();
    }
  };

  const openAttachment = async (document: DocumentRecord) => {
    let previewFile: File | null = null;
    try {
      const saved = await getDocumentAttachment(document.id);
      if (!saved) return Alert.alert('No attachment found', 'This record does not have a saved file.');
      const extension = saved.name.split('.').pop()?.replace(/[^a-z0-9]/gi, '') || 'bin';
      previewFile = new File(Paths.cache, `kinkeep-${document.id}.${extension}`);
      previewFile.create({ overwrite: true });
      await previewFile.write(saved.bytes);
      attachmentPreviewFile.current = previewFile;
      attachmentPreviewWentToBackground.current = false;
      attachmentPreviewActive.current = true;
      await previewFile.preview({ title: saved.name, mimeType: saved.mimeType });
      if (AppState.currentState === 'active') scheduleAttachmentPreviewReset();
    } catch (error) {
      if (previewFile?.exists) { try { previewFile.delete(); } catch {} }
      if (attachmentPreviewFile.current?.uri === previewFile?.uri) attachmentPreviewFile.current = null;
      attachmentPreviewWentToBackground.current = false;
      attachmentPreviewActive.current = false;
      if (attachmentPreviewReleaseTimer.current) clearTimeout(attachmentPreviewReleaseTimer.current);
      attachmentPreviewReleaseTimer.current = null;
      Alert.alert('Could not open attachment', error instanceof Error ? error.message : 'Install a PDF or image viewer and try again.');
    }
  };

  const createDocument = async () => {
    const expiryDate = parseExpiryDateEntry(docDate);
    if (!docTitle.trim() || !docPerson || !expiryDate) {
      return Alert.alert('Check the renewal details', 'Add a renewal name, select who it belongs to, and enter a valid expiry date.');
    }
    if (creatingGroup && !newGroupName.trim()) return Alert.alert('Group name needed', 'Enter a name for the new group, or cancel group creation.');
    let reminderPlanDays: number[] | null = null;
    if (customReminderPlan) {
      const parsedDays = customReminderDaysText.split(/[ ,]+/).map(Number).filter(Number.isFinite);
      if (!parsedDays.length || parsedDays.some((day) => !Number.isInteger(day) || day < 1 || day > 3650)) {
        return Alert.alert('Check reminder schedule', 'Enter reminder offsets as whole days from 1 to 3650, for example 30, 14, 7.');
      }
      reminderPlanDays = [...new Set(parsedDays)].sort((a, b) => b - a);
    }
    const groupId = creatingGroup ? await createOrGetDocumentGroup(newGroupName) : docGroupId || null;
    const record = { person_id: docPerson, title: docTitle, identifier: docNumber || null, expires_on: expiryDate, group_id: groupId, reminder_plan_days: reminderPlanDays ? JSON.stringify(reminderPlanDays) : null };
    if (editingDocumentId) {
      await updateDocument({ id: editingDocumentId, ...record, attachment, removeAttachment: removeExistingAttachment });
    } else {
      await addDocument({ id: newId(), ...record, attachment });
      if (!renewalMatchesTab(activeRenewalTab, record, windowMonths)) {
        setSelectedRenewalTab('all');
      }
    }
    setDocTitle(''); setShowDocumentNameSuggestions(false); setDocDate(''); setDocNumber(''); setDocGroupId(''); setCreatingGroup(false); setNewGroupName(''); setAttachment(null); setEditingDocumentId(null); setRemoveExistingAttachment(false); setCustomReminderPlan(false); setShowOwnReminderSchedule(false); setShowDatePicker(false); setModal(null); await refresh();
  };

  const editDocumentRecord = (document: DocumentRecord) => {
    setDocTitle(document.title); setShowDocumentNameSuggestions(false);
    setShowAdditionalDetails(Boolean(document.group_id || document.attachment_name || document.identifier));
    setCustomReminderPlan(Boolean(document.reminder_plan_days));
    setShowOwnReminderSchedule(Boolean(document.reminder_plan_days));
    if (document.reminder_plan_days) {
      try {
        const days: unknown = JSON.parse(document.reminder_plan_days);
        const text = Array.isArray(days) ? days.join(', ') : '30, 14, 7';
        setCustomReminderDaysText(text);
        setShowOwnReminderSchedule(!CUSTOM_REMINDER_PRESETS.some((preset) => normalizedReminderDays(text) === [...preset.days].sort((a, b) => b - a).join(',')));
      } catch { setCustomReminderDaysText('30, 14, 7'); setShowOwnReminderSchedule(true); }
    } else setCustomReminderDaysText('30, 14, 7');
    setDocPerson(document.person_id);
    setDocGroupId(document.group_id ?? '');
    setCreatingGroup(false);
    setNewGroupName('');
    setDocDate(formatExpiryDateEntry(document.expires_on));
    setDocNumber(document.identifier ?? '');
    setAttachment(null);
    setEditingDocumentId(document.id);
    setRemoveExistingAttachment(false);
    setShowDatePicker(false);
    setModal('document');
  };

  const reminderActions = (document: DocumentRecord, fromNotification = false) => {
    setReminderDocumentId(document.id);
    setReminderOpenedFromNotification(fromNotification);
    setSelectedReminderStatus(document.reminder_status);
    setPendingReminderSnoozeDays(null);
    setPendingReminderSnoozeUntil(null);
    setModal('reminders');
  };

  const saveReminderChoice = async (values: Parameters<typeof setDocumentReminder>[1]) => {
    if (!reminderDocumentId) return;
    await setDocumentReminder(reminderDocumentId, values);
    setPendingReminderSnoozeDays(null);
    setPendingReminderSnoozeUntil(null);
    setModal(null);
    await refresh();
  };

  const selectReminderSnooze = (days: number) => {
    const when = new Date(Date.now() + days * 86400000).toISOString();
    setSelectedReminderStatus('NO_ACTION');
    setPendingReminderSnoozeDays(days);
    setPendingReminderSnoozeUntil(when);
    setModal('reminders');
  };

  const confirmReminderStatus = () => {
    if (selectedReminderStatus === 'NO_ACTION') {
      if (pendingReminderSnoozeDays === null || !pendingReminderSnoozeUntil) {
        setModal('reminderSnooze');
        return;
      }
      void saveReminderChoice({ reminder_status: 'NO_ACTION', reminders_enabled: true, snooze_days: pendingReminderSnoozeDays, snooze_until: pendingReminderSnoozeUntil });
      return;
    }
    void saveReminderChoice({ reminder_status: selectedReminderStatus });
  };

  const renderReminderPopup = () => {
    const document = documents.find((item) => item.id === reminderDocumentId);
    if (!document) return null;
    const statusOptions = [
      ['NO_ACTION', 'No action yet'],
      ['WORKING', 'Working on it'],
      ['RENEWED', 'Already renewed'],
    ] as const;
    const reminderPreview = {
      ...document,
      reminder_status: selectedReminderStatus,
      reminders_enabled: pendingReminderSnoozeDays !== null ? 1 : document.reminders_enabled,
      snooze_days: pendingReminderSnoozeDays ?? document.snooze_days,
      snooze_until: pendingReminderSnoozeUntil ?? document.snooze_until,
    };
    const nextReminder = selectedReminderStatus === 'NO_ACTION' && reminderPreview.reminders_enabled
      ? getNextReminderDate(reminderPreview)
      : null;
    const nextReminderTime = nextReminder?.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const primaryButtonText = selectedReminderStatus === 'NO_ACTION'
      ? pendingReminderSnoozeDays !== null ? 'Save changes' : reminderOpenedFromNotification ? 'OK, noted' : 'Choose when to remind me'
      : selectedReminderStatus !== document.reminder_status ? 'Save changes' : 'OK, noted';
    return <>
      <Text style={styles.label}>Taken any action to renew?</Text>
      <View style={styles.choiceWrap}>{statusOptions.map(([value, label]) => <Pressable key={value} onPress={() => setSelectedReminderStatus(value)} style={[styles.windowChip, selectedReminderStatus === value && styles.windowChipActive]}><Text style={[styles.windowChipText, selectedReminderStatus === value && styles.windowChipTextActive]}>{label}</Text></Pressable>)}</View>
      {nextReminderTime
        ? <Text style={styles.reminderNote}>Your next reminder is scheduled for <Text style={styles.reminderNoteStrong}>{nextReminderTime}</Text>. Further notifications will be sent only while “No action yet” is selected, based on your reminder setting.</Text>
        : <Text style={styles.reminderNote}>As per current state you will not get notification.</Text>}
      <Pressable style={styles.button} onPress={() => selectedReminderStatus === 'NO_ACTION' && pendingReminderSnoozeDays === null && reminderOpenedFromNotification ? setModal(null) : confirmReminderStatus()}><Text style={styles.buttonText}>{primaryButtonText}</Text></Pressable>
      {selectedReminderStatus === 'NO_ACTION' && pendingReminderSnoozeDays === null && <Pressable style={styles.cancelButton} onPress={() => reminderOpenedFromNotification ? confirmReminderStatus() : setModal(null)}><Text style={styles.cancelButtonText}>{reminderOpenedFromNotification ? 'Choose when to remind me' : 'OK, noted'}</Text></Pressable>}
      {selectedReminderStatus === 'NO_ACTION' && pendingReminderSnoozeDays !== null && <Pressable style={styles.cancelButton} onPress={() => setModal('reminderSnooze')}><Text style={styles.cancelButtonText}>Change reminder timing</Text></Pressable>}
      <Pressable style={styles.cancelButton} onPress={() => void saveReminderChoice({ reminder_status: document.reminders_enabled ? selectedReminderStatus : 'NO_ACTION', reminders_enabled: !document.reminders_enabled, snooze_days: null, snooze_until: null })}><Text style={styles.reminderOffText}>{document.reminders_enabled ? 'Don’t remind for this renewal' : 'Turn reminders back on'}</Text></Pressable>
    </>;
  };

  useEffect(() => {
    if (locked || !pendingNotificationDocId || !documents.length) return;
    const document = documents.find((item) => item.id === pendingNotificationDocId);
    setPendingNotificationDocId(null);
    if (document) reminderActions(document, true);
    else Alert.alert('Renewal unavailable', 'This record may have been deleted.');
  }, [locked, pendingNotificationDocId, documents]);

  const confirmDeleteDocument = (document: DocumentRecord) => {
    Alert.alert('Delete renewal?', `“${document.title}” and its attachment will be deleted from this device.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void (async () => { try { await deleteDocument(document.id); await refresh(); } catch { Alert.alert('Could not delete renewal', 'Please try again.'); } })(); } },
    ]);
  };

  const showDocumentActions = (document: DocumentRecord) => {
    setActionDocumentId(document.id);
    setModal('documentActions');
  };
  const renewalTabs = useMemo<RenewalTab[]>(() => [
    { key: 'window', label: 'Expiry Window', kind: 'window' },
    { key: 'all', label: 'All Renewals', kind: 'all' },
    ...people.map((person): RenewalTab => ({ key: `person:${person.id}`, label: person.name, kind: 'person', id: person.id })),
    ...groups.filter((group) => documents.some((document) => document.group_id === group.id))
      .map((group): RenewalTab => ({ key: `group:${group.id}`, label: group.name, kind: 'group', id: group.id })),
  ], [people, groups, documents]);
  const activeRenewalTab = renewalTabs.find((tab) => tab.key === selectedRenewalTab) ?? renewalTabs[0];
  useEffect(() => {
    if (!documentsLoaded || !notificationSettingsResume.current) return;
    const resume = notificationSettingsResume.current;
    notificationSettingsResume.current = null;
    setSelectedRenewalTab(renewalTabs.some((tab) => tab.key === resume.selectedTab) ? resume.selectedTab : 'window');
    setWindowMonths(resume.windowMonths);
  }, [documentsLoaded, renewalTabs]);
  useEffect(() => {
    if (activeRenewalTab.key !== selectedRenewalTab) setSelectedRenewalTab(activeRenewalTab.key);
  }, [activeRenewalTab.key, selectedRenewalTab]);
  const visibleDocs = useMemo(() => {
    return documents.filter((document) => renewalMatchesTab(activeRenewalTab, document, windowMonths));
  }, [documents, windowMonths, activeRenewalTab]);
  const openNewRenewal = () => {
    if (!people.length) return Alert.alert('Add a family member first');
    setEditingDocumentId(null);
    setRemoveExistingAttachment(false);
    setDocPerson(activeRenewalTab.kind === 'person' ? activeRenewalTab.id ?? '' : people.length === 1 ? people[0].id : '');
    setDocGroupId(activeRenewalTab.kind === 'group' ? activeRenewalTab.id ?? '' : '');
    setCreatingGroup(false);
    setNewGroupName('');
    setDocTitle('');
    setShowDocumentNameSuggestions(false);
    setShowAdditionalDetails(false);
    setCustomReminderPlan(false);
    setCustomReminderDaysText('30, 14, 7');
    setShowOwnReminderSchedule(false);
    setDocDate('');
    setDocNumber('');
    setAttachment(null);
    setShowDatePicker(false);
    setModal('document');
  };
  const calendarDates = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const offset = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    return [...Array(offset).fill(null), ...Array.from({ length: days }, (_, index) => new Date(year, month, index + 1))] as Array<Date | null>;
  }, [calendarMonth]);
  const matchingDocumentNameSuggestions = useMemo(() => {
    const query = docTitle.trim().toLocaleLowerCase();
    if (!showDocumentNameSuggestions || query.length < 2) return [];
    return DOCUMENT_NAME_SUGGESTIONS
      .filter((suggestion) => !(suggestion.value.toLocaleLowerCase() === query && suggestion.label.toLocaleLowerCase() === query)
        && (suggestion.value.toLocaleLowerCase().includes(query) || suggestion.label.toLocaleLowerCase().includes(query) || suggestion.searchText.toLocaleLowerCase().includes(query)))
      .sort((left, right) => {
        const leftStarts = left.value.toLocaleLowerCase().startsWith(query) || left.label.toLocaleLowerCase().startsWith(query) || left.searchText.toLocaleLowerCase().startsWith(query);
        const rightStarts = right.value.toLocaleLowerCase().startsWith(query) || right.label.toLocaleLowerCase().startsWith(query) || right.searchText.toLocaleLowerCase().startsWith(query);
        return Number(!leftStarts) - Number(!rightStarts);
      });
  }, [docTitle, showDocumentNameSuggestions]);
  const matchingRelationshipSuggestions = useMemo(() => {
    const query = relationship.trim().toLocaleLowerCase();
    if (!showRelationshipSuggestions || !query) return [];
    return RELATIONSHIP_SUGGESTIONS.filter((item) => item.toLocaleLowerCase().includes(query));
  }, [relationship, showRelationshipSuggestions]);
  const selectedReminderPreset = CUSTOM_REMINDER_PRESETS.find((preset) => normalizedReminderDays(customReminderDaysText) === [...preset.days].sort((a, b) => b - a).join(','))?.key ?? null;
  const selectedReminderDaysSummary = customReminderDaysText.split(/[ ,]+/).map(Number).filter((day) => Number.isInteger(day) && day > 0).sort((a, b) => b - a).join(', ');
  const openDatePicker = () => {
    Keyboard.dismiss();
    const parsedDate = parseExpiryDateEntry(docDate);
    const selected = parsedDate ? new Date(`${parsedDate}T00:00:00`) : new Date();
    setCalendarMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
    setYearRangeStart(selected.getFullYear() - 10);
    setShowYearPicker(false);
    setShowDatePicker(!showDatePicker);
  };
  const selectExpiryDate = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    setDocDate(formatExpiryDateEntry(`${year}-${month}-${day}`));
    setShowDatePicker(false);
  };  const expired = visibleDocs.filter((document) => document.expires_on < today());
  const upcoming = visibleDocs.filter((document) => document.expires_on >= today());

  if (!ready) return <View style={styles.loading}><ActivityIndicator color={GREEN} /><Text style={styles.muted}>Preparing your encrypted family vault…</Text></View>;
  if (locked) return <SafeAreaView style={styles.safe}><ExpoStatusBar style="dark" /><View style={styles.lock}><View style={styles.logo}><Image source={require('./assets/app-icon.png')} style={styles.logoImage} resizeMode="cover" /></View><Text style={styles.title}>Welcome back</Text><Text style={styles.subtitle}>Your renewal records are encrypted on this device.</Text><Pressable style={[styles.button, styles.unlockButton]} onPress={unlock} disabled={busy}><Text style={styles.buttonText}>{busy ? 'Checking…' : 'Unlock with device security'}</Text></Pressable></View></SafeAreaView>;
  if (!ownerName) return <SafeAreaView style={styles.safe}><ExpoStatusBar style="dark" /><View style={styles.setup}><View style={styles.logo}><Image source={require('./assets/app-icon.png')} style={styles.logoImage} resizeMode="cover" /></View><Text style={styles.kicker}>PRIVATE ALL RENEWALS TRACKER</Text><Text style={styles.title}>Never miss a renewal.</Text><Text style={styles.subtitle}>Your records stay on this device, encrypted. Start with the person who owns this device.</Text><Text style={styles.label}>Your name</Text><TextInput style={styles.input} value={ownerInput} onChangeText={setOwnerInput} placeholder="e.g. Anjali" autoCapitalize="words" /><Pressable style={styles.button} onPress={setup}><Text style={styles.buttonText}>Create local profile</Text></Pressable><Text style={styles.privacy}>No email. No cloud account. No server storage.</Text><Pressable style={styles.cancelButton} onPress={openBackupManager}><Text style={styles.cancelButtonText}>Restore encrypted backup</Text></Pressable></View>{modal === 'backup' && <Modal visible transparent animationType="slide" onRequestClose={closeModal}><View style={styles.modalShade}><ScrollView style={styles.modal} contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled"><View style={styles.modalHead}><Text style={styles.modalTitle}>Backup & restore</Text><Pressable onPress={closeModal}><Text style={styles.close}>×</Text></Pressable></View>{renderBackupModal()}</ScrollView></View></Modal>}</SafeAreaView>;

  const personAvatar = (name: string, personId = name) => {
    let hash = 2166136261;
    for (let index = 0; index < personId.length; index += 1) {
      hash = Math.imul(hash ^ personId.charCodeAt(index), 16777619);
    }
    const color = PERSON_AVATAR_COLORS[(hash >>> 0) % PERSON_AVATAR_COLORS.length];
    return <View style={[styles.avatar, { backgroundColor: color.background }]}><Text style={[styles.avatarText, { color: color.foreground }]}>{name.slice(0, 1).toUpperCase()}</Text></View>;
  };
  const documentRow = (document: DocumentRecord) => {
    const isExpired = document.expires_on < today();
    const days = Math.ceil((new Date(`${document.expires_on}T00:00:00`).getTime() - new Date(`${today()}T00:00:00`).getTime()) / 86400000);
    const appearance = documentAppearance(document.title);
    const needsAttention = document.reminder_status === 'NO_ACTION' && document.reminders_enabled === 1 && (isExpired || days <= 30);
    const attentionTone = needsAttention ? (isExpired ? 'expired' : 'due') : null;
    return <View key={document.id} style={styles.documentRow}><DocumentIcon name={appearance.icon} background={appearance.background} /><View style={styles.docContent}><Text style={styles.docTitle}>{document.title}</Text>{document.identifier && <Text style={styles.docMeta}>No. {document.identifier}</Text>}{document.group_name && <Text style={styles.groupDocLabel}>{document.group_name}</Text>}<View style={styles.docPerson}>{personAvatar(document.person_name, document.person_id)}<Text style={styles.personText}>{document.person_name}</Text></View>{document.attachment_name && <Pressable style={styles.attachmentLink} onPress={() => void openAttachment(document)}><Text style={styles.attachmentLinkText} numberOfLines={1}>📎 {document.attachment_name}</Text></Pressable>}</View><View style={styles.docRight}><Text style={styles.docDate}>{dateLabel(document.expires_on)}</Text><View style={styles.badgeWithPing}><View style={[styles.badge, isExpired ? styles.expired : days <= 30 ? styles.due : styles.soon]}><Text style={[styles.badgeText, isExpired ? styles.expiredText : days <= 30 ? styles.dueText : styles.soonText]}>{isExpired ? 'Expired' : days === 0 ? 'Due today' : days <= 30 ? `${days} days` : 'Upcoming'}</Text></View>{attentionTone && <NotificationPing tone={attentionTone} />}</View><Pressable style={styles.docMenu} onPress={() => showDocumentActions(document)} accessibilityLabel="Edit or delete renewal"><Text style={styles.docMenuText}>•••</Text></Pressable></View></View>;
  };

  function renderSettingsModal() {
    return <>
      <Text style={styles.notificationPromptText}>Manage reminders, encrypted backups and app security on this device.</Text>
      <Text style={styles.label}>Notifications</Text>
      <Pressable style={styles.actionOption} onPress={() => void openNotificationGuidance()}>
        <Text style={styles.actionOptionText}>Notifications & badges</Text>
        <Text style={styles.suggestionHint}>Review reminder access and badge guidance.</Text>
      </Pressable>
      <Text style={styles.label}>Data</Text>
      <Pressable style={styles.actionOption} onPress={openBackupManager}>
        <Text style={styles.actionOptionText}>Backup & restore</Text>
        <Text style={styles.suggestionHint}>Create or restore a passphrase-protected backup.</Text>
      </Pressable>
      <Text style={styles.label}>Security</Text>
      <Text style={styles.suggestionHint}>Your renewal records are encrypted on this device and protected by device security when you unlock the app.</Text>
      <Pressable style={styles.actionOption} onPress={() => { setModal(null); setLocked(true); }}>
        <Text style={styles.actionOptionText}>Lock app now</Text>
      </Pressable>
    </>;
  }

  function renderNotificationPrompt() {
    return <>
      {notificationPermissionGranted ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 18 }}>
          <Text style={{ color: '#4d865b', fontSize: 19, fontWeight: '900' }}>✓</Text>
          <Text style={{ color: '#315d49', fontSize: 13, fontWeight: '800' }}>Great, notifications are enabled.</Text>
        </View>
      ) : (
        <Text style={styles.notificationPromptText}>Enable expiry reminders to get a heads-up before renewals are due.</Text>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 22 }}>
        <MaterialDesignIcons name="bell-badge-outline" size={25} color={GREEN} />
        <Text style={{ flex: 1, color: INK, fontSize: 14, fontWeight: '800' }}>We recommend enabling app icon badges</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="What are app icon badges?"
          accessibilityState={{ expanded: showBadgeHelp }}
          onPress={() => setShowBadgeHelp((visible) => !visible)}
          style={{ width: 25, height: 25, borderRadius: 13, borderWidth: 1, borderColor: '#9aa99e', alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={{ color: '#65756a', fontSize: 15, fontWeight: '800' }}>?</Text>
        </Pressable>
      </View>
      <Text style={{ color: '#53655a', fontSize: 12, lineHeight: 18, marginTop: 8 }}>
        A badge can help you notice renewals that need attention.
      </Text>
      {showBadgeHelp ? (
        <Text style={{ color: '#65756a', fontSize: 11, lineHeight: 16, marginTop: 8, backgroundColor: '#eef3ed', borderRadius: 9, padding: 10 }}>
          App icon badges are the small dot or number shown on the My Renewals icon. You can enable them in your device’s notification or launcher settings.
        </Text>
      ) : null}
      <Text style={{ color: '#89958b', fontSize: 10, lineHeight: 15, marginTop: 7 }}>
        Badge availability and settings vary by device. We can’t confirm whether badges are enabled.
      </Text>
      {!notificationPermissionGranted && <Text style={styles.formPrivacy}>We’ll ask at most twice if reminders stay off.</Text>}
      {notificationPromptError ? <Text style={styles.notificationPromptError}>{notificationPromptError}</Text> : null}
      <Pressable style={styles.button} onPress={() => void enableNotificationAccess()}>
        <Text style={styles.buttonText}>{notificationPromptNeedsSettings ? 'Open notification settings' : notificationPermissionGranted ? 'Review notification settings' : 'Enable reminders'}</Text>
      </Pressable>
      <Pressable style={styles.cancelButton} onPress={dismissNotificationPrompt}>
        <Text style={styles.cancelButtonText}>{notificationPermissionGranted ? 'Done' : 'Not now'}</Text>
      </Pressable>
    </>;
  }

  function renderBackupModal() {
    return backupMode === 'menu' ? <>
    <Text style={styles.notificationPromptText}>Create an encrypted backup file to keep a copy of your family renewals and attachments. The file stays under your control; My Renewals does not upload it.</Text>
    <Text style={styles.formPrivacy}>You’ll need the passphrase to restore it. We cannot recover a forgotten passphrase.</Text>
    {ownerName ? <Pressable style={styles.button} onPress={() => { setBackupMode('create'); setBackupError(''); }}><Text style={styles.buttonText}>Create encrypted backup</Text></Pressable> : null}
    <Pressable style={styles.actionOption} onPress={() => void chooseBackupFile()}><Text style={styles.actionOptionText}>Restore from backup file</Text></Pressable>
    <Pressable style={styles.cancelButton} onPress={closeModal}><Text style={styles.cancelButtonText}>Close</Text></Pressable>
  </> : backupMode === 'create' ? <>
    <Text style={styles.notificationPromptText}>Choose a long, unique passphrase with at least 12 non-space characters. Enter the same passphrase when restoring this backup.</Text>
    <Text style={styles.label}>Backup passphrase</Text>
    <TextInput style={styles.input} value={backupPassphrase} onChangeText={setBackupPassphrase} secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="newPassword" placeholder="At least 12 characters" editable={!busy}/>
    <Text style={styles.label}>Confirm passphrase</Text>
    <TextInput style={styles.input} value={backupPassphraseConfirm} onChangeText={setBackupPassphraseConfirm} secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="newPassword" placeholder="Re-enter passphrase" editable={!busy}/>
    {backupError ? <Text style={styles.notificationPromptError}>{backupError}</Text> : null}
    <Pressable style={styles.button} onPress={() => void createBackup()} disabled={busy}><Text style={styles.buttonText}>{busy ? 'Preparing encrypted backup…' : 'Choose where to save it'}</Text></Pressable>
    <Pressable style={styles.cancelButton} onPress={() => { if (!busy) { setBackupPassphrase(''); setBackupPassphraseConfirm(''); setBackupMode('menu'); setBackupError(''); } }}><Text style={styles.cancelButtonText}>Back</Text></Pressable>
  </> : <>
    <Text style={styles.notificationPromptText}>Selected backup: {backupSourceName}</Text>
    <Text style={styles.label}>Backup passphrase</Text>
    <TextInput style={styles.input} value={backupPassphrase} onChangeText={setBackupPassphrase} secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="password" placeholder="Enter its passphrase" editable={!busy}/>
    {backupError ? <Text style={styles.notificationPromptError}>{backupError}</Text> : null}
    <Pressable style={styles.button} onPress={restoreBackup} disabled={busy}><Text style={styles.buttonText}>{busy ? 'Restoring…' : 'Restore backup'}</Text></Pressable>
    <Pressable style={styles.cancelButton} onPress={() => { if (!busy) { setBackupMode('menu'); setBackupSourceUri(null); setBackupPassphrase(''); setBackupError(''); } }}><Text style={styles.cancelButtonText}>Back</Text></Pressable>
  </>;
  }

  function closeModal() {
    if (busy) return;
    if (modal === 'notificationPrompt') {
      dismissNotificationPrompt();
      return;
    }
    if (modal === 'backup') {
      setBackupPassphrase('');
      setBackupPassphraseConfirm('');
      setBackupSourceUri(null);
      setBackupSourceName('');
      setBackupError('');
      setBackupMode('menu');
      const returnToSettings = backupReturnToSettings.current;
      backupReturnToSettings.current = false;
      setModal(returnToSettings ? 'settings' : null);
      setEditingDocumentId(null);
      return;
    }
    setModal(null);
    setEditingDocumentId(null);
  }

  return <SafeAreaView style={styles.safe}><ExpoStatusBar style="dark" /><ScrollView contentContainerStyle={styles.page}>
    <View style={styles.header}><View style={{ flex: 1 }}><Text style={styles.kicker}>MY RENEWALS · ON THIS DEVICE</Text><Text style={styles.title}>My Renewals</Text><Text style={styles.subtitle}>{timeGreeting}, {ownerName}</Text></View><View style={styles.headerActions}><Pressable onPress={openSettings} style={styles.lockButton} accessibilityRole="button" accessibilityLabel="Settings"><Text style={styles.lockIcon}>⚙️</Text></Pressable></View></View>

    <View style={styles.sectionHeader}><View style={{ flex: 1 }}><Text style={styles.sectionTitle}>Renewals</Text><Text style={styles.sectionSub}>{activeRenewalTab.kind === 'window' ? 'Past 6 months expirations + next' : activeRenewalTab.kind === 'all' ? 'All tracked renewals' : activeRenewalTab.kind === 'person' ? `Renewals for ${activeRenewalTab.label}` : `Renewals in ${activeRenewalTab.label}`}</Text></View>{activeRenewalTab.kind === 'window' && <View style={styles.window}><Text style={styles.windowLabel}>{windowMonths} months</Text></View>}</View>
    <View style={styles.renewalTabStrip} onLayout={(event) => setRenewalTabBarWidth(event.nativeEvent.layout.width)}>
      {tabOverflow && <View style={styles.tabArrowSlot}>{tabEdges.left && <Pressable style={styles.tabArrow} accessibilityRole="button" accessibilityLabel="Scroll tabs left" onPress={() => scrollRenewalTabs(-1)}><Text style={styles.tabArrowText}>‹</Text></Pressable>}</View>}
      <View style={styles.tabViewport}>
    <ScrollView ref={renewalTabScrollRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.renewalTabBar}
      onLayout={(event) => setRenewalTabViewport(event.nativeEvent.layout.width)}
      onContentSizeChange={(width) => setRenewalTabContentWidth(width)}
      onScrollBeginDrag={dismissTabHint}
      onScroll={(event) => {
        const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
        renewalTabOffset.current = contentOffset.x;
        updateTabEdges(contentOffset.x, layoutMeasurement.width, contentSize.width);
      }} scrollEventThrottle={16}>
      {renewalTabs.map((tab) => <Pressable key={tab.key}
        onLayout={(event) => {
          const { x, width } = event.nativeEvent.layout;
          renewalTabLayouts.current.set(tab.key, { x, width });
          if (tab.key === selectedRenewalTab) revealRenewalTab(tab.key);
        }}
        onPress={() => { setSelectedRenewalTab(tab.key); revealRenewalTab(tab.key); }} accessibilityRole="tab" accessibilityLabel={tab.kind === 'person' ? `Family member, ${tab.label}` : tab.kind === 'group' ? `Group, ${tab.label}` : tab.label} accessibilityState={{ selected: activeRenewalTab.key === tab.key }} style={[styles.renewalTab, activeRenewalTab.key === tab.key && styles.renewalTabActive]}><Text style={[styles.renewalTabText, activeRenewalTab.key === tab.key && styles.renewalTabTextActive]}>{tab.kind === 'person' ? '👤 ' : tab.kind === 'group' ? '📁 ' : ''}{tab.label}</Text></Pressable>)}
    </ScrollView>
      {tabOverflow && tabEdges.left && <View pointerEvents="none" style={[styles.tabFade, styles.tabFadeLeft]}>{[0.8, 0.55, 0.3, 0.1].map((opacity) => <View key={opacity} style={[styles.tabFadeStep, { backgroundColor: `rgba(246,247,242,${opacity})` }]} />)}</View>}
      {tabOverflow && tabEdges.right && <View pointerEvents="none" style={[styles.tabFade, styles.tabFadeRight]}>{[0.1, 0.3, 0.55, 0.8].map((opacity) => <View key={opacity} style={[styles.tabFadeStep, { backgroundColor: `rgba(246,247,242,${opacity})` }]} />)}</View>}
      </View>
      {tabOverflow && <View style={styles.tabArrowSlot}>{tabEdges.right && <Pressable style={styles.tabArrow} accessibilityRole="button" accessibilityLabel="Scroll tabs right" onPress={() => scrollRenewalTabs(1)}><Text style={styles.tabArrowText}>›</Text></Pressable>}</View>}
    </View>
    {tabOverflow && showTabHint && <Text style={styles.tabSwipeHint}>↔  Swipe or tap the arrows to see more tabs</Text>}
    {activeRenewalTab.kind === 'window' && <View style={styles.windowOptions}>{[3, 6, 9, 12].map((month) => <Pressable key={month} onPress={() => setWindowMonths(month)} style={[styles.windowChip, month === windowMonths && styles.windowChipActive]}><Text style={[styles.windowChipText, month === windowMonths && styles.windowChipTextActive]}>{month} mo</Text></Pressable>)}</View>}
    <View style={styles.groupTitle}><Text style={styles.groupText}>PAST EXPIRATIONS</Text><Text style={styles.groupCount}>{expired.length}</Text></View>
    {expired.length ? expired.map(documentRow) : <Text style={styles.empty}>{activeRenewalTab.kind === 'window' ? 'Nothing expired in past 6 months.' : 'No expired renewals. Nice and tidy.'}</Text>}
    <View style={styles.groupTitle}><Text style={styles.groupText}>{activeRenewalTab.kind === 'window' ? `DUE IN THE NEXT ${windowMonths} MONTHS` : 'UPCOMING RENEWALS'}</Text><Text style={styles.groupCount}>{upcoming.length}</Text></View>
    {upcoming.length ? upcoming.map(documentRow) : <Text style={styles.empty}>{activeRenewalTab.kind === 'window' ? 'No upcoming renewals in this window.' : 'No upcoming renewals.'}</Text>}
    <View style={styles.familySection}><View style={styles.sectionHeader}><View><Text style={styles.sectionTitle}>Your family</Text><Text style={styles.sectionSub}>All renewals live on this device</Text></View><Pressable style={styles.smallButton} onPress={() => { setEditingPersonId(null); setPersonName(''); setRelationship('Spouse'); setModal('person'); }}><Text style={styles.smallButtonText}>+ Add</Text></Pressable></View><View style={styles.familyCard}>{people.map((person) => <View key={person.id} style={styles.familyRow}><Pressable style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityRole="button" accessibilityLabel={"View renewals for " + person.name} onPress={() => setSelectedRenewalTab("person:" + person.id)}>{personAvatar(person.name, person.id)}<View style={{ flex: 1 }}><Text style={styles.personName}>{person.name}</Text><Text style={styles.personRole}>{person.relationship}</Text></View><Text style={styles.personDocCount}>{documents.filter((d) => d.person_id === person.id).length} renewals</Text></Pressable><View style={{ alignItems: 'flex-end', gap: 6 }}><View style={{ flexDirection: 'row', gap: 12 }}><Pressable accessibilityRole="button" onPress={() => editPerson(person)}><Text style={styles.personAction}>Edit</Text></Pressable>{person.relationship !== 'Me' && <Pressable accessibilityRole="button" onPress={() => confirmDeletePerson(person)}><Text style={[styles.personAction, { color: '#a8483e' }]}>Delete</Text></Pressable>}</View></View></View>)}</View></View>
  </ScrollView><Pressable style={[styles.fab, { bottom: Math.max(insets.bottom + 14, 28) }]} onPress={openNewRenewal}><Text style={styles.fabText}>＋</Text><Text style={styles.fabLabel}>Add Renewal</Text></Pressable>
  <Modal visible={modal !== null} transparent animationType="slide" onRequestClose={closeModal}><KeyboardAvoidingView style={[styles.modalShade, { paddingBottom: Math.max(insets.bottom, 8) }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView ref={modalScrollRef} style={styles.modal} contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 20, 40) + keyboardExtraSpace }} keyboardShouldPersistTaps="handled"><View style={styles.modalHead}><Text style={styles.modalTitle}>{modal === 'settings' ? 'Settings' : modal === 'backup' ? 'Backup & restore' : modal === 'notificationPrompt' ? 'Stay ahead of expirations' : modal === 'person' ? editingPersonId ? 'Edit family member' : 'Add family member' : modal === 'documentActions' ? 'Renewal options' : modal === 'reminders' ? (() => { const doc = documents.find((item) => item.id === reminderDocumentId); return doc ? `${doc.title} ${doc.expires_on < today() ? 'expired' : 'expires'} ${dateLabel(doc.expires_on)}` : 'Reminder & status'; })() : modal === 'reminderSnooze' ? 'Remind me later' : editingDocumentId ? 'Edit renewal' : 'Add a renewal'}</Text><Pressable onPress={closeModal}><Text style={styles.close}>×</Text></Pressable></View>
    {modal === 'settings' ? renderSettingsModal() : modal === 'backup' ? renderBackupModal() : modal === 'notificationPrompt' ? renderNotificationPrompt() : modal === 'documentActions' ? (() => { const document = documents.find((item) => item.id === actionDocumentId); if (!document) return null; return <><Text style={styles.sectionSub}>Choose an action for “{document.title}”.</Text><Pressable style={styles.actionOption} onPress={() => { setModal(null); editDocumentRecord(document); }}><Text style={styles.actionOptionText}>Edit renewal</Text></Pressable><Pressable style={styles.actionOption} onPress={() => reminderActions(document)}><Text style={styles.actionOptionText}>Reminder & status</Text></Pressable><Pressable style={styles.actionOption} onPress={() => { setModal(null); confirmDeleteDocument(document); }}><Text style={[styles.actionOptionText, { color: '#a8483e' }]}>Delete renewal</Text></Pressable><Pressable style={styles.cancelButton} onPress={() => setModal(null)}><Text style={styles.cancelButtonText}>Cancel</Text></Pressable></>; })() : modal === 'reminders' ? renderReminderPopup() : modal === 'reminderSnooze' ? (() => { const document = documents.find((item) => item.id === reminderDocumentId); if (!document) return null; const remaining = Math.ceil((expiryDateMs(document.expires_on) - new Date(`${today()}T00:00:00`).getTime()) / 86400000); const choices = remaining > REMINDER_CONFIG.nearDueDays ? REMINDER_CONFIG.farDueSnoozeDays : REMINDER_CONFIG.nearDueSnoozeDays; return <><Text style={styles.sectionSub}>{document.title}</Text><Text style={styles.label}>Remind me in</Text><View style={styles.choiceWrap}>{choices.map((days) => <Pressable key={days} style={styles.windowChip} onPress={() => selectReminderSnooze(days)}><Text style={styles.windowChipText}>{days === 1 ? 'Tomorrow' : `${days} days`}</Text></Pressable>)}</View><Pressable style={styles.cancelButton} onPress={() => setModal(null)}><Text style={styles.cancelButtonText}>Cancel</Text></Pressable></>; })() : modal === 'person' ? <><Text style={styles.label}>Name</Text><TextInput style={styles.input} value={personName} onChangeText={setPersonName} placeholder="Family member’s name" autoCapitalize="words"/><Text style={styles.label}>Relationship</Text><TextInput style={styles.input} value={relationship} editable={!(editingPersonId && people.find((person) => person.id === editingPersonId)?.relationship === 'Me')} onChangeText={(value) => { setRelationship(value); setShowRelationshipSuggestions(true); }} onFocus={() => { if (!editingPersonId && relationship === 'Spouse') setRelationship(''); setShowRelationshipSuggestions(relationship.trim().length > 0); }} placeholder="e.g. Parent, child"/>{matchingRelationshipSuggestions.length > 0 && <ScrollView style={styles.documentSuggestionList} nestedScrollEnabled keyboardShouldPersistTaps="always">{matchingRelationshipSuggestions.map((item) => <Pressable key={item} style={styles.documentSuggestion} accessibilityRole="button" onPress={() => { setRelationship(item); setShowRelationshipSuggestions(false); Keyboard.dismiss(); }}><Text style={styles.documentSuggestionText}>{item}</Text></Pressable>)}</ScrollView>}<Pressable style={styles.button} onPress={createPerson}><Text style={styles.buttonText}>{editingPersonId ? 'Save changes' : 'Add family member'}</Text></Pressable></> : <><Text style={styles.label}>Renewal name <Text style={styles.required}>*</Text></Text><TextInput style={styles.input} value={docTitle} onChangeText={(value) => { setDocTitle(value); setShowDocumentNameSuggestions(true); }} onFocus={() => setShowDocumentNameSuggestions(docTitle.trim().length >= 2)} placeholder="e.g. Passport" autoCapitalize="words"/><Text style={styles.suggestionHint}>Type 2+ characters for suggestions. Choose a short form, then add details if needed (e.g. RC Activa).</Text>{matchingDocumentNameSuggestions.length > 0 && <ScrollView style={styles.documentSuggestionList} nestedScrollEnabled keyboardShouldPersistTaps="always">{matchingDocumentNameSuggestions.map((suggestion) => <Pressable key={suggestion.value} style={styles.documentSuggestion} accessibilityRole="button" onPress={() => { setDocTitle(suggestion.value); setShowDocumentNameSuggestions(false); Keyboard.dismiss(); }}><Text style={styles.documentSuggestionText}>{suggestion.value === suggestion.label ? suggestion.label : `${suggestion.value} — ${suggestion.label}`}</Text></Pressable>)}</ScrollView>}<Text style={styles.label}>Expiry date <Text style={styles.required}>*</Text></Text><View style={styles.dateEntryRow}><TextInput style={[styles.input, styles.dateInput]} value={docDate} onChangeText={setDocDate} placeholder={expiryDateEntryPlaceholder()} keyboardType="numbers-and-punctuation"/><Pressable style={styles.datePickerButton} onPress={openDatePicker}><Text style={styles.datePickerButtonText}>{showDatePicker ? 'Close calendar' : 'Choose date'}</Text></Pressable></View>
{showDatePicker && <View style={styles.calendar}><View style={styles.calendarHeader}>
  {showYearPicker ? <><Pressable style={styles.calendarNav} onPress={() => setYearRangeStart(yearRangeStart - 20)}><Text style={styles.calendarNavText}>‹</Text></Pressable><Text style={styles.calendarMonth}>Choose year</Text><Pressable style={styles.calendarNav} onPress={() => setYearRangeStart(yearRangeStart + 20)}><Text style={styles.calendarNavText}>›</Text></Pressable></> : <><Pressable style={styles.calendarNav} onPress={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}><Text style={styles.calendarNavText}>‹</Text></Pressable><Pressable onPress={() => { setYearRangeStart(calendarMonth.getFullYear() - 10); setShowYearPicker(true); }}><Text style={styles.calendarMonth}>{calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })} ▾</Text></Pressable><Pressable style={styles.calendarNav} onPress={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}><Text style={styles.calendarNavText}>›</Text></Pressable></>}
</View>
{showYearPicker ? <View style={styles.yearGrid}>{Array.from({ length: 21 }, (_, index) => yearRangeStart + index).map((year) => <Pressable key={year} onPress={() => { setCalendarMonth(new Date(year, calendarMonth.getMonth(), 1)); setShowYearPicker(false); }} style={[styles.yearOption, year === calendarMonth.getFullYear() && styles.calendarSelected]}><Text style={[styles.calendarDayText, year === calendarMonth.getFullYear() && styles.calendarSelectedText]}>{year}</Text></Pressable>)}</View> : <View style={styles.calendarGrid}>{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => <Text key={`${day}${index}`} style={[styles.calendarDay, styles.calendarWeekday]}>{day}</Text>)}{calendarDates.map((date, index) => date ? <Pressable key={date.toISOString()} style={[styles.calendarDay, parseExpiryDateEntry(docDate) === `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` && styles.calendarSelected]} onPress={() => selectExpiryDate(date)}><Text style={[styles.calendarDayText, parseExpiryDateEntry(docDate) === `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` && styles.calendarSelectedText]}>{date.getDate()}</Text></Pressable> : <View key={`blank-${index}`} style={styles.calendarDay}/>)}</View>}</View>}<Text style={styles.label}>Family member <Text style={styles.required}>*</Text></Text><View style={styles.choiceWrap}>{people.map((person) => <Pressable key={person.id} onPress={() => setDocPerson(person.id)} style={[styles.windowChip, docPerson === person.id && styles.windowChipActive]}><Text style={[styles.windowChipText, docPerson === person.id && styles.windowChipTextActive]}>{person.name}</Text></Pressable>)}</View><Text style={styles.label}>Reminder plan</Text><View style={styles.choiceWrap}><Pressable style={[styles.windowChip, !customReminderPlan && styles.windowChipActive]} onPress={() => setCustomReminderPlan(false)}><Text style={[styles.windowChipText, !customReminderPlan && styles.windowChipTextActive]}>Use app suggested reminders</Text></Pressable><Pressable style={[styles.windowChip, customReminderPlan && styles.windowChipActive]} onPress={() => { setCustomReminderPlan(true); setShowOwnReminderSchedule(false); }}><Text style={[styles.windowChipText, customReminderPlan && styles.windowChipTextActive]}>No, I will customize</Text></Pressable></View><Text style={styles.suggestionHint}>{customReminderPlan ? 'Your selected schedule is saved for this renewal.' : 'Suggested reminders before expiry, in days: ' + suggestedReminderDays(docTitle).join(', ')}</Text>{customReminderPlan && <><Text style={styles.label}>Choose a schedule</Text><View style={styles.choiceWrap}><Pressable style={[styles.windowChip, selectedReminderPreset === 'early' && styles.windowChipActive]} onPress={() => { setCustomReminderDaysText('365, 270, 180, 120, 90, 60, 30, 14, 7'); setShowOwnReminderSchedule(false); }}><Text style={[styles.windowChipText, selectedReminderPreset === 'early' && styles.windowChipTextActive]}>Early planning</Text></Pressable><Pressable style={[styles.windowChip, selectedReminderPreset === 'standard' && styles.windowChipActive]} onPress={() => { setCustomReminderDaysText('120, 90, 60, 30, 14, 7'); setShowOwnReminderSchedule(false); }}><Text style={[styles.windowChipText, selectedReminderPreset === 'standard' && styles.windowChipTextActive]}>Standard</Text></Pressable><Pressable style={[styles.windowChip, selectedReminderPreset === 'short' && styles.windowChipActive]} onPress={() => { setCustomReminderDaysText('30, 14, 7'); setShowOwnReminderSchedule(false); }}><Text style={[styles.windowChipText, selectedReminderPreset === 'short' && styles.windowChipTextActive]}>Short notice</Text></Pressable><Pressable style={[styles.windowChip, showOwnReminderSchedule && !selectedReminderPreset && styles.windowChipActive]} onPress={() => setShowOwnReminderSchedule(true)}><Text style={[styles.windowChipText, showOwnReminderSchedule && !selectedReminderPreset && styles.windowChipTextActive]}>Choose my own schedule</Text></Pressable></View><Text style={styles.suggestionHint}>{showOwnReminderSchedule ? 'Custom reminders, days before expiry: ' + (selectedReminderDaysSummary || 'No days selected') : 'Selected reminders, days before expiry: ' + (selectedReminderDaysSummary || 'No days selected')}</Text>{showOwnReminderSchedule && <><Text style={styles.suggestionHint}>Enter days before expiry, separated by commas. For example, 60, 30, 14, 7.</Text><TextInput style={styles.input} value={customReminderDaysText} onChangeText={setCustomReminderDaysText} placeholder="60, 30, 14, 7" keyboardType="numbers-and-punctuation"/></>}</>}<Pressable style={styles.additionalDetailsToggle} onPress={() => setShowAdditionalDetails(!showAdditionalDetails)} accessibilityRole="button" accessibilityState={{ expanded: showAdditionalDetails }}><View><Text style={styles.additionalDetailsTitle}>Additional details <Text style={styles.optional}>Optional</Text></Text><Text style={styles.suggestionHint}>Group, attachment and reference number</Text></View><Text style={styles.additionalDetailsChevron}>{showAdditionalDetails ? '⌃' : '⌄'}</Text></Pressable>{showAdditionalDetails && <><Text style={styles.label}>Group <Text style={styles.optional}>Optional</Text></Text><View style={styles.choiceWrap}><Pressable onPress={() => { setDocGroupId(''); setCreatingGroup(false); setNewGroupName(''); }} style={[styles.windowChip, !docGroupId && !creatingGroup && styles.windowChipActive]}><Text style={[styles.windowChipText, !docGroupId && !creatingGroup && styles.windowChipTextActive]}>No group</Text></Pressable>{groups.map((group) => <Pressable key={group.id} onPress={() => { setDocGroupId(group.id); setCreatingGroup(false); setNewGroupName(''); }} style={[styles.windowChip, docGroupId === group.id && styles.windowChipActive]}><Text style={[styles.windowChipText, docGroupId === group.id && styles.windowChipTextActive]}>{group.name}</Text></Pressable>)}<Pressable onPress={() => { setDocGroupId(''); setCreatingGroup(true); }} style={[styles.windowChip, creatingGroup && styles.windowChipActive]}><Text style={[styles.windowChipText, creatingGroup && styles.windowChipTextActive]}>+ New group</Text></Pressable></View><View style={styles.groupHelp}>
  <Text style={styles.groupHint}>Group related renewals, such as a car's RC, PUC and insurance, to see them together.</Text>
  <Pressable onPress={() => setShowGroupHelp(!showGroupHelp)} accessibilityRole="button" accessibilityState={{ expanded: showGroupHelp }}><Text style={styles.groupHelpLink}>{showGroupHelp ? 'Show less' : 'Learn more'}</Text></Pressable>
  {showGroupHelp && <View style={styles.groupHelpDetails}><Text style={styles.groupHelpHeading}>Organize renewals with groups</Text><Text style={styles.groupHint}>Create a group called BMW and add its registration certificate (RC), PUC certificate and motor insurance policy. A BMW tab will appear on My Renewals. Tap it to see those renewals and their expiry dates together.</Text><Text style={styles.groupHint}>You can also create groups for Home, Family Travel or other related renewals.</Text></View>}
</View>
{creatingGroup && <Text style={styles.groupHint}>Choose a meaningful name, such as BMW or Home. A tab appears when you save a renewal in this group.</Text>}{creatingGroup && <View style={styles.groupNameEntry}><TextInput style={[styles.input, styles.groupNameInput]} value={newGroupName} onChangeText={setNewGroupName} placeholder="e.g. Honda City" autoCapitalize="words"/><Pressable onPress={() => { setCreatingGroup(false); setNewGroupName(''); }}><Text style={styles.removeAttachment}>Cancel</Text></Pressable></View>}<Text style={styles.label}>Attachment <Text style={styles.optional}>Optional</Text></Text>
<Pressable style={styles.attachButton} onPress={() => Alert.alert('Add an attachment', 'Choose an existing PDF or photo, or take a new photo.', [{ text: 'Choose PDF or photo', onPress: () => void chooseAttachmentFile() }, { text: 'Take a photo', onPress: () => void takePhoto() }, { text: 'Cancel', style: 'cancel' }])}><Text style={styles.attachButtonIcon}>＋</Text><Text style={styles.attachButtonText}>{attachment ? 'Replace attachment' : 'Add PDF or photo'}</Text></Pressable>
{attachment ? <View style={styles.attachmentPreview}><Text style={styles.attachmentName} numberOfLines={1}>📎 {attachment.name} · {(attachment.size / (1024 * 1024)).toFixed(1)} MB</Text><Pressable onPress={() => setAttachment(null)}><Text style={styles.removeAttachment}>Remove</Text></Pressable></View> : editingDocumentId && !removeExistingAttachment && documents.find((item) => item.id === editingDocumentId)?.attachment_name ? <View style={styles.attachmentPreview}><Text style={styles.attachmentName} numberOfLines={1}>📎 {documents.find((item) => item.id === editingDocumentId)?.attachment_name}</Text><Pressable onPress={() => setRemoveExistingAttachment(true)}><Text style={styles.removeAttachment}>Remove</Text></Pressable></View> : removeExistingAttachment ? <Text style={styles.formPrivacy}>Attachment will be removed when you save.</Text> : null}<Text style={styles.label}>Reference number <Text style={styles.optional}>Optional</Text></Text><TextInput style={styles.input} value={docNumber} onChangeText={setDocNumber} onFocus={() => { referenceFocused.current = true; requestAnimationFrame(() => setTimeout(revealReference, 80)); }} onBlur={() => { referenceFocused.current = false; }} placeholder="Leave blank to skip"/></>}<Pressable style={styles.button} onPress={createDocument}><Text style={styles.buttonText}>{editingDocumentId ? 'Save changes' : 'Save renewal'}</Text></Pressable><Text style={styles.formPrivacy}>Saved only in this device’s encrypted database.</Text></>}
  </ScrollView>{modal === 'backup' && busy && <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: '#101b1670', alignItems: 'center', justifyContent: 'center' }}><View style={{ minWidth: 230, maxWidth: '85%', padding: 22, borderRadius: 16, backgroundColor: 'white', alignItems: 'center', gap: 14 }}><ActivityIndicator size="large" color={GREEN} /><Text style={{ color: INK, fontSize: 13, fontWeight: '700', textAlign: 'center' }}>{backupMode === 'create' ? 'Creating and saving encrypted backup…' : 'Restoring encrypted backup…'}</Text></View></View>}</KeyboardAvoidingView></Modal></SafeAreaView>;
}

const styles = StyleSheet.create({
  backupEntry: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#e1ede3', borderColor: '#d4e2d5', borderWidth: 1, borderRadius: 12, minHeight: 46, paddingHorizontal: 14, marginBottom: 20 },
  backupEntryIcon: { fontSize: 17 },
  backupEntryText: { flex: 1, color: GREEN, fontSize: 12, fontWeight: '800' },
  backupEntryArrow: { color: GREEN, fontSize: 22, lineHeight: 25, fontWeight: '700' },
  additionalDetailsToggle: { marginTop: 20, paddingVertical: 12, paddingHorizontal: 12, backgroundColor: '#eef3ed', borderRadius: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  additionalDetailsTitle: { color: GREEN, fontSize: 13, fontWeight: '800' },
  additionalDetailsChevron: { color: GREEN, fontSize: 20, fontWeight: '800', paddingHorizontal: 5 },
  required: { color: '#c5443e', fontSize: 15, fontWeight: '900' },
  personAction: { color: GREEN, fontSize: 12, fontWeight: '700' },
  groupHelp: { marginTop: 8, alignItems: 'flex-start', gap: 5 },
  groupHint: { color: '#65756a', fontSize: 11, lineHeight: 16 },
  groupHelpLink: { color: GREEN, fontSize: 12, fontWeight: '700', textDecorationLine: 'underline' },
  groupHelpDetails: { backgroundColor: '#eef3ed', borderRadius: 10, padding: 10, gap: 5, alignSelf: 'stretch' },
  groupHelpHeading: { color: GREEN, fontSize: 12, fontWeight: '700' },
  headerActions: { flexDirection: 'row', gap: 8 },
  renewalTabStrip: { flexDirection: 'row', alignItems: 'center' },
  tabViewport: { flex: 1, minWidth: 0 },
  tabArrowSlot: { width: 28, alignItems: 'center', justifyContent: 'center' },
  tabArrow: { width: 28, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: '#e1ede3' },
  tabArrowText: { color: GREEN, fontSize: 25, fontWeight: '700', lineHeight: 29 },
  tabFade: { position: 'absolute', top: 0, bottom: 0, width: 12, flexDirection: 'row' },
  tabFadeLeft: { left: 0 },
  tabFadeRight: { right: 0 },
  tabFadeStep: { flex: 1 },
  tabSwipeHint: { color: MUTED, fontSize: 11, marginBottom: 7 },
  renewalTabBar: { gap: 8, paddingVertical: 12, paddingRight: 6 },
  renewalTab: { backgroundColor: '#eef1ec', borderRadius: 18, paddingVertical: 9, paddingHorizontal: 14 },
  renewalTabActive: { backgroundColor: GREEN },
  renewalTabText: { color: '#53655a', fontSize: 12, fontWeight: '700' },
  renewalTabTextActive: { color: 'white' },
  safe: { flex: 1, backgroundColor: '#f6f7f2' }, page: { padding: 22, paddingBottom: 116 }, loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#f6f7f2' }, muted: { color: MUTED },
  setup: { flex: 1, justifyContent: 'center', padding: 30 }, lock: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }, unlockButton: { alignSelf: 'stretch', marginHorizontal: 8 }, logo: { width: 54, height: 54, borderRadius: 19, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center', marginBottom: 24, overflow: 'hidden' }, logoImage: { width: 54, height: 54, borderRadius: 19 }, kicker: { color: '#829087', fontSize: 10, fontWeight: '800', letterSpacing: 1.6, marginBottom: 8 }, title: { color: INK, fontWeight: '800', fontSize: 31, letterSpacing: -1, lineHeight: 38 }, subtitle: { color: MUTED, fontSize: 14, lineHeight: 21, marginTop: 7 }, label: { color: '#58665d', fontSize: 12, fontWeight: '700', marginTop: 18, marginBottom: 7 }, input: { backgroundColor: 'white', borderColor: '#e4eae2', borderWidth: 1, borderRadius: 11, height: 47, paddingHorizontal: 13, color: INK, fontSize: 14 }, button: { backgroundColor: GREEN, borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginTop: 20 }, buttonText: { color: 'white', fontSize: 13, fontWeight: '700' }, privacy: { textAlign: 'center', color: '#89958b', fontSize: 11, marginTop: 18 }, header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 22 }, lockButton: { backgroundColor: '#e9f1e9', borderColor: '#d4e2d5', borderWidth: 1, width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, lockIcon: { fontSize: 20 }, sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, sectionTitle: { color: INK, fontSize: 18, fontWeight: '800' }, sectionSub: { color: MUTED, fontSize: 11, marginTop: 3 }, window: { backgroundColor: 'white', borderRadius: 10, borderWidth: 1, borderColor: '#e7ebe5', paddingVertical: 8, paddingHorizontal: 11 }, windowLabel: { color: '#526057', fontSize: 11, fontWeight: '700' }, windowOptions: { flexDirection: 'row', gap: 7, marginVertical: 13 }, windowChip: { backgroundColor: '#eef1ec', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20 }, windowChipActive: { backgroundColor: '#dcebe0' }, windowChipText: { color: '#718076', fontSize: 11, fontWeight: '700' }, windowChipTextActive: { color: GREEN }, groupTitle: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 17, marginBottom: 7 }, groupText: { color: '#78857b', fontSize: 10, fontWeight: '800', letterSpacing: 1 }, groupCount: { color: '#7e8b81', backgroundColor: '#e9ede7', paddingHorizontal: 7, paddingVertical: 3, overflow: 'hidden', borderRadius: 10, fontSize: 10 }, documentRow: { backgroundColor: 'white', borderWidth: 1, borderColor: '#e8ece6', borderRadius: 13, padding: 11, marginBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }, docIcon: { width: 37, height: 37, borderRadius: 12, backgroundColor: '#edf3ed', alignItems: 'center', justifyContent: 'center' }, docGlyph: { fontSize: 18, lineHeight: 22 }, docContent: { flex: 1 }, docTitle: { color: INK, fontSize: 13, fontWeight: '700' }, docMeta: { color: '#89948d', fontSize: 10, marginTop: 3 }, groupDocLabel: { color: GREEN, fontSize: 9, fontWeight: '700', marginTop: 3 }, docPerson: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 7 }, avatar: { width: 22, height: 22, backgroundColor: '#e5e9df', borderRadius: 11, alignItems: 'center', justifyContent: 'center' }, avatarText: { color: '#48644e', fontSize: 9, fontWeight: '800' }, personText: { color: '#657168', fontSize: 10, fontWeight: '600' }, docRight: { alignItems: 'flex-end', gap: 7 }, badgeWithPing: { flexDirection: 'row', alignItems: 'center', gap: 6 }, notificationPing: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' }, notificationPingRing: { position: 'absolute', width: 8, height: 8, borderRadius: 4 }, notificationPingDot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1, borderColor: 'white' }, docMenu: { width: 30, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: '#eef1ec' }, docMenuText: { color: GREEN, fontSize: 13, fontWeight: '800', letterSpacing: 1 }, docDate: { color: '#46544a', fontSize: 10, fontWeight: '700' }, badge: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 12 }, expired: { backgroundColor: '#fae9e6' }, due: { backgroundColor: '#fff2de' }, soon: { backgroundColor: '#e9f2e9' }, badgeText: { fontSize: 9, fontWeight: '800' }, expiredText: { color: '#a8483e' }, dueText: { color: '#a96c1c' }, soonText: { color: '#47754b' }, empty: { backgroundColor: 'white', color: MUTED, fontSize: 12, borderRadius: 12, padding: 17, marginBottom: 8 }, viewAllButton: { marginTop: 12, marginBottom: 4, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'white', borderWidth: 1, borderColor: '#e3e9e1', borderRadius: 11, paddingHorizontal: 15, paddingVertical: 10 }, viewAllText: { color: GREEN, fontSize: 12, fontWeight: '700' }, viewAllChevron: { color: GREEN, fontSize: 17, fontWeight: '700' }, familySection: { marginTop: 28 }, smallButton: { backgroundColor: '#e1ede3', borderRadius: 10, paddingHorizontal: 13, paddingVertical: 9 }, smallButtonText: { color: GREEN, fontSize: 11, fontWeight: '800' }, familyCard: { backgroundColor: 'white', borderColor: '#e8ece6', borderWidth: 1, borderRadius: 14, marginTop: 12, paddingHorizontal: 13 }, familyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f0f2ee' }, personName: { color: INK, fontSize: 12, fontWeight: '700' }, personRole: { color: MUTED, fontSize: 10, marginTop: 2 }, personDocCount: { color: MUTED, fontSize: 10 }, fab: { position: 'absolute', bottom: 19, left: 22, right: 22, backgroundColor: GREEN, paddingVertical: 14, borderRadius: 14, flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center', elevation: 4 }, fabText: { color: 'white', fontSize: 18, lineHeight: 20 }, fabLabel: { color: 'white', fontWeight: '800', fontSize: 13 }, modalShade: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#101b1680' }, modal: { backgroundColor: '#f9faf7', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 22, paddingBottom: 36, maxHeight: '92%' }, modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, modalTitle: { color: INK, fontSize: 20, fontWeight: '800' }, close: { color: MUTED, fontSize: 27, paddingHorizontal: 5 }, optional: { color: '#98a19a', fontSize: 10, fontWeight: '500' }, choiceWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 }, attachButton: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#b9c8b9', borderRadius: 11, backgroundColor: 'white', minHeight: 46, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 9 }, attachButtonIcon: { color: GREEN, fontSize: 18 }, attachButtonText: { color: GREEN, fontSize: 12, fontWeight: '700' }, attachmentPreview: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8, backgroundColor: '#eef3ed', borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8 }, attachmentName: { flex: 1, color: '#53655a', fontSize: 10 }, removeAttachment: { color: '#a8483e', fontWeight: '700', fontSize: 10 }, attachmentLink: { marginTop: 5 }, attachmentLinkText: { color: GREEN, fontSize: 10, fontWeight: '700' }, dateEntryRow: { flexDirection: 'row', gap: 8, alignItems: 'center' }, dateInput: { flex: 1 }, datePickerButton: { backgroundColor: '#e1ede3', paddingHorizontal: 12, height: 47, borderRadius: 11, justifyContent: 'center' }, datePickerButtonText: { color: GREEN, fontSize: 11, fontWeight: '700' }, calendar: { marginTop: 9, backgroundColor: 'white', borderWidth: 1, borderColor: '#e4eae2', borderRadius: 12, padding: 9 }, calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }, calendarNav: { width: 34, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: '#eef1ec' }, calendarNavText: { color: GREEN, fontSize: 22, lineHeight: 25 }, calendarMonth: { color: INK, fontSize: 13, fontWeight: '700' }, calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' }, yearGrid: { flexDirection: 'row', flexWrap: 'wrap', maxHeight: 224 }, yearOption: { width: '20%', height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 18 }, calendarDay: { width: '14.2857%', height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16 }, calendarWeekday: { color: MUTED, fontSize: 10, fontWeight: '700' }, calendarDayText: { color: INK, fontSize: 11 }, calendarSelected: { backgroundColor: GREEN }, calendarSelectedText: { color: 'white', fontWeight: '800' }, groupsSection: { marginTop: 28 }, groupCard: { backgroundColor: 'white', borderColor: '#e8ece6', borderWidth: 1, borderRadius: 14, marginTop: 9, overflow: 'hidden' }, groupCardHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 13 }, groupCardTitle: { color: INK, fontSize: 13, fontWeight: '800' }, groupCardMeta: { color: MUTED, fontSize: 10, marginTop: 4 }, groupChevron: { color: GREEN, fontSize: 20, fontWeight: '700', paddingHorizontal: 5 }, groupCardDocuments: { paddingHorizontal: 10, paddingBottom: 4 }, groupNameEntry: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }, groupNameInput: { flex: 1 }, documentSuggestionList: { maxHeight: 210, marginTop: 6, backgroundColor: 'white', borderColor: '#e4eae2', borderWidth: 1, borderRadius: 10 }, documentSuggestion: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f0f2ee' }, documentSuggestionText: { color: GREEN, fontSize: 12, fontWeight: '600' }, suggestionHint: { color: MUTED, fontSize: 10, marginTop: 5 }, reminderNote: { color: '#718076', backgroundColor: '#eef3ed', borderRadius: 10, padding: 11, fontSize: 11, lineHeight: 16, marginTop: 14 }, reminderNoteStrong: { color: INK, fontWeight: '800' }, notificationPromptText: { color: '#53655a', fontSize: 13, lineHeight: 20, marginTop: 17 }, notificationPromptError: { color: '#a8483e', fontSize: 11, lineHeight: 16, marginTop: 10 }, reminderOffText: { color: '#718076', fontSize: 12, fontWeight: '700' }, actionOption: { backgroundColor: 'white', borderWidth: 1, borderColor: '#e4eae2', borderRadius: 11, paddingVertical: 14, paddingHorizontal: 14, marginTop: 9 }, actionOptionText: { color: GREEN, fontSize: 13, fontWeight: '700' }, cancelButton: { alignItems: 'center', paddingVertical: 14, marginTop: 8 }, cancelButtonText: { color: GREEN, fontSize: 13, fontWeight: '700' }, formPrivacy: { color: '#89958b', fontSize: 10, textAlign: 'center', marginTop: 12 },
});


export default function App() {
  return <SafeAreaProvider><AppContent /></SafeAreaProvider>;
}
