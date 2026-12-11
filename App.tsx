import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, AppState, Keyboard, Linking, Modal, Platform, Pressable, ScrollView,
  Image, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import {
  addDocument, addPerson, createOrGetDocumentGroup, createOrGetUserCategory, deleteDocument, getDocumentAttachment, getNotificationPromptCount, getOwner, initializeLocalStore, listDocumentGroups, listDocuments, listPeople, listUserCategories, recordNotificationPrompt, saveOwner, updateDocument,
} from './src/localDb';
import type { DocumentAttachment, DocumentGroup, DocumentRecord, Person } from './src/localDb';
import { setDocumentReminder } from './src/localDb';
import { configureLocalReminders, getNextReminderDate, requestReminderPermission, rescheduleDocumentReminders, syncAttentionBadge } from './src/localReminders';
import { REMINDER_CONFIG } from './src/reminderConfig';
import { categoryAppearance, documentAppearance, normalizeUserCategory, PROMINENT_CATEGORIES } from './src/documentCategories';

const GREEN = '#244f3c';
const INK = '#18261f';
const MUTED = '#78847c';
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

function dateLabel(dateString: string) {
  return new Date(`${dateString}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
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
  return <View style={styles.notificationPing} accessibilityLabel={tone === 'expired' ? 'Expired document needs attention' : 'Document due soon'}><Animated.View style={[styles.notificationPingRing, { backgroundColor: tone === 'expired' ? '#bd5145' : '#be7d1e', opacity, transform: [{ scale }] }]} /><View style={[styles.notificationPingDot, { backgroundColor: tone === 'expired' ? '#bd5145' : '#be7d1e' }]} /></View>;
}

function AppContent() {
  const insets = useSafeAreaInsets();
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
  const [ownerName, setOwnerName] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [userCategories, setUserCategories] = useState<string[]>([]);
  const [groups, setGroups] = useState<DocumentGroup[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [documentsLoaded, setDocumentsLoaded] = useState(false);
  const [windowMonths, setWindowMonths] = useState(6);
  const [showAllDocuments, setShowAllDocuments] = useState(false);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<'person' | 'document' | 'reminders' | 'reminderSnooze' | 'documentActions' | 'notificationPrompt' | null>(null);
  const [ownerInput, setOwnerInput] = useState('');
  const [personName, setPersonName] = useState('');
  const [relationship, setRelationship] = useState('Spouse');
  const [docTitle, setDocTitle] = useState('');
  const [docPerson, setDocPerson] = useState('');
  const [docGroupId, setDocGroupId] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [docCategory, setDocCategory] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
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
  const [reminderDocumentId, setReminderDocumentId] = useState<string | null>(null);
  const [selectedReminderStatus, setSelectedReminderStatus] = useState<'NO_ACTION' | 'WORKING' | 'RENEWED'>('NO_ACTION');
  const [pendingReminderSnoozeDays, setPendingReminderSnoozeDays] = useState<number | null>(null);
  const [pendingReminderSnoozeUntil, setPendingReminderSnoozeUntil] = useState<string | null>(null);
  const [actionDocumentId, setActionDocumentId] = useState<string | null>(null);
  const [notificationPromptNeedsSettings, setNotificationPromptNeedsSettings] = useState(false);
  const [notificationPromptError, setNotificationPromptError] = useState('');
  const notificationPromptChecked = useRef(false);
  const notificationSettingsOpened = useRef(false);

  const refresh = useCallback(async () => {
    const profile = await getOwner();
    if (profile) {
      setOwnerName(profile.owner_name);
      setPeople(await listPeople());
      setUserCategories(await listUserCategories());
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
        const profile = await getOwner();
        if (profile) {
          setOwnerName(profile.owner_name);
          setLocked(true);
        }
        setReady(true);
      } catch (error) {
        Alert.alert('Could not open When is My Renewal', error instanceof Error ? error.message : 'The encrypted local store could not be opened.');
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
            notificationPromptChecked.current = true;
            completed = true;
            return;
          }
          const permission = await Notifications.getPermissionsAsync();
          const channel = Platform.OS === 'android'
            ? await Notifications.getNotificationChannelAsync('expiry-reminders')
            : null;
          const badgeDisabled = Platform.OS === 'ios'
            ? permission.ios?.allowsBadge === false
            : Platform.OS === 'android' && channel?.showBadge === false;
          if (cancelled) return;
          notificationPromptChecked.current = true;
          completed = true;
          if (permission.granted && !badgeDisabled) return;
          await recordNotificationPrompt();
          setNotificationPromptNeedsSettings(permission.granted || !permission.canAskAgain);
          setNotificationPromptError('');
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
      notificationSettingsOpened.current = false;
      void (async () => {
        if (!(await notificationOrBadgeIsOff())) {
          setNotificationPromptError('');
          setModal(null);
          await rescheduleDocumentReminders(documents);
        }
      })();
    });
    return () => subscription.remove();
  }, [modal, documents]);

  useEffect(() => {
    if (!ownerName) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncAttentionBadge(documents);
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
      promptMessage: 'Unlock your family records',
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
    setUserCategories([]);
    setGroups([]);
    setDocuments([]);
    setDocumentsLoaded(true);
    setOwnerInput('');
  };

  const createPerson = async () => {
    if (!personName.trim()) return Alert.alert('Name needed', 'Enter a family member’s name.');
    await addPerson(personName, relationship);
    setPersonName(''); setModal(null); await refresh();
  };

  const enableNotificationAccess = async () => {
    setNotificationPromptError('');
    try {
      if (notificationPromptNeedsSettings) {
        notificationSettingsOpened.current = true;
        await Linking.openSettings();
        return;
      }
      const granted = await requestReminderPermission();
      if (!granted) {
        setNotificationPromptNeedsSettings(true);
        setNotificationPromptError('Notifications are still off. You can enable them in your device settings.');
        return;
      }
      if (await notificationOrBadgeIsOff()) {
        setNotificationPromptNeedsSettings(true);
        setNotificationPromptError('Notifications are on, but badges or other notification settings may still be off. You can review them in device settings.');
        return;
      }
      setModal(null);
      await rescheduleDocumentReminders(documents);
    } catch {
      notificationSettingsOpened.current = false;
      setNotificationPromptError('Could not open notification settings. You can enable them from your device settings.');
      setNotificationPromptNeedsSettings(true);
    }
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
    }
  };
  const takePhoto = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Camera permission needed', 'Allow When is My Renewal to use the camera to photograph a document.');
      return;
    }
    try {
      const result = await ImagePicker.launchCameraAsync({ quality: 0.9 });
      if (!result.canceled) {
        const photo = result.assets[0];
        await prepareAttachment(photo.uri, photo.fileName || `document-photo-${Date.now()}.jpg`, photo.mimeType || 'image/jpeg', photo.fileSize, true);
      }
    } catch {
      Alert.alert('Could not open camera', 'Try again or choose a photo from your library.');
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
    if (creatingCategory && !newCategoryName.trim()) return Alert.alert('Category name needed', 'Enter a category name, or cancel category creation.');
    const categoryName = creatingCategory ? normalizeUserCategory(newCategoryName) : docCategory;
    if (!docTitle.trim() || !docPerson || !categoryName || !/^\d{4}-\d{2}-\d{2}$/.test(docDate) || Number.isNaN(new Date(`${docDate}T00:00:00`).getTime())) {
      return Alert.alert('Check the document details', 'Add a document name, select who it belongs to and a category, and enter a valid expiry date.');
    }
    if (creatingGroup && !newGroupName.trim()) return Alert.alert('Group name needed', 'Enter a name for the new group, or cancel group creation.');
    const groupId = creatingGroup ? await createOrGetDocumentGroup(newGroupName) : docGroupId || null;
    const finalCategory = creatingCategory ? await createOrGetUserCategory(categoryName) : categoryName;
    const record = { person_id: docPerson, title: docTitle, category: finalCategory, identifier: docNumber || null, expires_on: docDate, group_id: groupId };
    if (editingDocumentId) {
      await updateDocument({ id: editingDocumentId, ...record, attachment, removeAttachment: removeExistingAttachment });
    } else {
      await addDocument({ id: newId(), ...record, attachment });
    }
    setDocTitle(''); setDocDate(''); setDocNumber(''); setDocCategory(''); setCreatingCategory(false); setNewCategoryName(''); setDocGroupId(''); setCreatingGroup(false); setNewGroupName(''); setAttachment(null); setEditingDocumentId(null); setRemoveExistingAttachment(false); setShowDatePicker(false); setModal(null); await refresh();
  };

  const editDocumentRecord = (document: DocumentRecord) => {
    setDocTitle(document.title);
    setDocPerson(document.person_id);
    setDocGroupId(document.group_id ?? '');
    setCreatingGroup(false);
    setNewGroupName('');
    setDocCategory(document.category);
    setCreatingCategory(false);
    setNewCategoryName('');
    setDocDate(document.expires_on);
    setDocNumber(document.identifier ?? '');
    setAttachment(null);
    setEditingDocumentId(document.id);
    setRemoveExistingAttachment(false);
    setShowDatePicker(false);
    setModal('document');
  };

  const reminderActions = (document: DocumentRecord) => {
    setReminderDocumentId(document.id);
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
      ? pendingReminderSnoozeDays !== null ? 'Save changes' : 'Choose when to remind me'
      : selectedReminderStatus !== document.reminder_status ? 'Save changes' : 'OK, noted';
    return <>
      <Text style={styles.label}>Taken any action to renew?</Text>
      <View style={styles.categoryWrap}>{statusOptions.map(([value, label]) => <Pressable key={value} onPress={() => setSelectedReminderStatus(value)} style={[styles.windowChip, selectedReminderStatus === value && styles.windowChipActive]}><Text style={[styles.windowChipText, selectedReminderStatus === value && styles.windowChipTextActive]}>{label}</Text></Pressable>)}</View>
      {nextReminderTime
        ? <Text style={styles.reminderNote}>Your next reminder is scheduled for <Text style={styles.reminderNoteStrong}>{nextReminderTime}</Text>. Further notifications will be sent only while “No action yet” is selected, based on your reminder setting.</Text>
        : <Text style={styles.reminderNote}>As per current state you will not get notification.</Text>}
      <Pressable style={styles.button} onPress={confirmReminderStatus}><Text style={styles.buttonText}>{primaryButtonText}</Text></Pressable>
      {selectedReminderStatus === 'NO_ACTION' && pendingReminderSnoozeDays !== null && <Pressable style={styles.cancelButton} onPress={() => setModal('reminderSnooze')}><Text style={styles.cancelButtonText}>Change reminder timing</Text></Pressable>}
      <Pressable style={styles.cancelButton} onPress={() => void saveReminderChoice({ reminder_status: document.reminders_enabled ? selectedReminderStatus : 'NO_ACTION', reminders_enabled: !document.reminders_enabled, snooze_days: null, snooze_until: null })}><Text style={styles.reminderOffText}>{document.reminders_enabled ? 'Don’t remind for this document' : 'Turn reminders back on'}</Text></Pressable>
    </>;
  };

  useEffect(() => {
    if (locked || !pendingNotificationDocId || !documents.length) return;
    const document = documents.find((item) => item.id === pendingNotificationDocId);
    setPendingNotificationDocId(null);
    if (document) reminderActions(document);
    else Alert.alert('Document unavailable', 'This record may have been deleted.');
  }, [locked, pendingNotificationDocId, documents]);

  const confirmDeleteDocument = (document: DocumentRecord) => {
    Alert.alert('Delete document?', `“${document.title}” and its attachment will be deleted from this device.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void (async () => { try { await deleteDocument(document.id); await refresh(); } catch { Alert.alert('Could not delete document', 'Please try again.'); } })(); } },
    ]);
  };

  const showDocumentActions = (document: DocumentRecord) => {
    setActionDocumentId(document.id);
    setModal('documentActions');
  };  const visibleDocs = useMemo(() => showAllDocuments ? documents : documents.filter((document) => document.expires_on < today() ? withinPastMonths(document.expires_on, 6) : withinMonths(document.expires_on, windowMonths)), [documents, windowMonths, showAllDocuments]);
  const calendarDates = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const offset = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    return [...Array(offset).fill(null), ...Array.from({ length: days }, (_, index) => new Date(year, month, index + 1))] as Array<Date | null>;
  }, [calendarMonth]);
  const openDatePicker = () => {
    Keyboard.dismiss();
    const selected = docDate ? new Date(`${docDate}T00:00:00`) : new Date();
    setCalendarMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
    setYearRangeStart(selected.getFullYear() - 10);
    setShowYearPicker(false);
    setShowDatePicker(!showDatePicker);
  };
  const selectExpiryDate = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    setDocDate(`${year}-${month}-${day}`);
    setShowDatePicker(false);
  };  const expired = visibleDocs.filter((document) => document.expires_on < today());
  const upcoming = visibleDocs.filter((document) => document.expires_on >= today());
  const groupSummaries = groups.map((group) => ({
    group,
    documents: visibleDocs.filter((document) => document.group_id === group.id),
  })).filter((item) => item.documents.length > 0);

  if (!ready) return <View style={styles.loading}><ActivityIndicator color={GREEN} /><Text style={styles.muted}>Preparing your encrypted family vault…</Text></View>;
  if (locked) return <SafeAreaView style={styles.safe}><ExpoStatusBar style="dark" /><View style={styles.lock}><View style={styles.logo}><Image source={require('./assets/app-icon.png')} style={styles.logoImage} resizeMode="cover" /></View><Text style={styles.title}>Welcome back</Text><Text style={styles.subtitle}>Your family records are encrypted on this device.</Text><Pressable style={[styles.button, styles.unlockButton]} onPress={unlock} disabled={busy}><Text style={styles.buttonText}>{busy ? 'Checking…' : 'Unlock with device security'}</Text></Pressable></View></SafeAreaView>;
  if (!ownerName) return <SafeAreaView style={styles.safe}><ExpoStatusBar style="dark" /><View style={styles.setup}><View style={styles.logo}><Image source={require('./assets/app-icon.png')} style={styles.logoImage} resizeMode="cover" /></View><Text style={styles.kicker}>PRIVATE FAMILY VAULT</Text><Text style={styles.title}>Keep renewals{ '\n' }in one place.</Text><Text style={styles.subtitle}>Your records stay on this device, encrypted. Start with the person who owns this device.</Text><Text style={styles.label}>Your name</Text><TextInput style={styles.input} value={ownerInput} onChangeText={setOwnerInput} placeholder="e.g. Anjali" autoCapitalize="words" /><Pressable style={styles.button} onPress={setup}><Text style={styles.buttonText}>Create local profile</Text></Pressable><Text style={styles.privacy}>No email. No cloud account. No server storage.</Text></View></SafeAreaView>;

  const personAvatar = (name: string) => <View style={styles.avatar}><Text style={styles.avatarText}>{name.slice(0, 1).toUpperCase()}</Text></View>;
  const documentRow = (document: DocumentRecord) => {
    const isExpired = document.expires_on < today();
    const days = Math.ceil((new Date(`${document.expires_on}T00:00:00`).getTime() - new Date(`${today()}T00:00:00`).getTime()) / 86400000);
    const appearance = documentAppearance(document.title, document.category);
    const needsAttention = document.reminder_status === 'NO_ACTION' && document.reminders_enabled === 1 && (isExpired || days <= 30);
    const attentionTone = needsAttention ? (isExpired ? 'expired' : 'due') : null;
    return <View key={document.id} style={styles.documentRow}><View style={[styles.docIcon, { backgroundColor: appearance.background }]}><Text style={styles.docGlyph}>{appearance.icon}</Text></View><View style={styles.docContent}><Text style={styles.docTitle}>{document.title}</Text><Text style={styles.docMeta}>{document.category}{document.identifier ? ` · ${document.identifier}` : ''}</Text>{document.group_name && <Text style={styles.groupDocLabel}>{document.group_name}</Text>}<View style={styles.docPerson}>{personAvatar(document.person_name)}<Text style={styles.personText}>{document.person_name}</Text></View>{document.attachment_name && <Pressable style={styles.attachmentLink} onPress={() => void openAttachment(document)}><Text style={styles.attachmentLinkText} numberOfLines={1}>📎 {document.attachment_name}</Text></Pressable>}</View><View style={styles.docRight}><Text style={styles.docDate}>{dateLabel(document.expires_on)}</Text><View style={styles.badgeWithPing}><View style={[styles.badge, isExpired ? styles.expired : days <= 30 ? styles.due : styles.soon]}><Text style={[styles.badgeText, isExpired ? styles.expiredText : days <= 30 ? styles.dueText : styles.soonText]}>{isExpired ? 'Expired' : days === 0 ? 'Due today' : days <= 30 ? `${days} days` : 'Upcoming'}</Text></View>{attentionTone && <NotificationPing tone={attentionTone} />}</View><Pressable style={styles.docMenu} onPress={() => showDocumentActions(document)} accessibilityLabel="Edit or delete document"><Text style={styles.docMenuText}>•••</Text></Pressable></View></View>;
  };

  const groupSection = groupSummaries.length > 0 ? <View style={styles.groupsSection}>
    <View style={styles.sectionHeader}><View><Text style={styles.sectionTitle}>Groups</Text><Text style={styles.sectionSub}>{showAllDocuments ? 'All related documents grouped by asset' : 'Related documents in the selected window'}</Text></View></View>
    {groupSummaries.map(({ group, documents: groupDocuments }) => {
      const expiredCount = groupDocuments.filter((document) => document.expires_on < today()).length;
      const dueSoonCount = groupDocuments.filter((document) => document.expires_on >= today() && Math.ceil((expiryDateMs(document.expires_on) - expiryDateMs(today())) / 86400000) <= 30).length;
      const summary = [expiredCount ? expiredCount + ' expired' : '', dueSoonCount ? dueSoonCount + ' due soon' : ''].filter(Boolean).join(' · ') || 'No immediate expiry';
      return <View key={group.id} style={styles.groupCard}>
        <Pressable style={styles.groupCardHead} onPress={() => setExpandedGroupId(expandedGroupId === group.id ? null : group.id)}>
          <View style={{ flex: 1 }}><Text style={styles.groupCardTitle}>{group.name}</Text><Text style={styles.groupCardMeta}>{groupDocuments.length} {groupDocuments.length === 1 ? 'document' : 'documents'} · {summary}</Text></View>
          <Text style={styles.groupChevron}>{expandedGroupId === group.id ? '⌃' : '›'}</Text>
        </Pressable>
        {expandedGroupId === group.id && <View style={styles.groupCardDocuments}>{groupDocuments.map(documentRow)}</View>}
      </View>;
    })}
  </View> : null;

  return <SafeAreaView style={styles.safe}><ExpoStatusBar style="dark" /><ScrollView contentContainerStyle={styles.page}>
    <View style={styles.header}><View><Text style={styles.kicker}>WHEN IS MY RENEWAL · ON THIS DEVICE</Text><Text style={styles.title}>My renewals</Text><Text style={styles.subtitle}>Good morning, {ownerName}</Text></View><Pressable onPress={() => { setLocked(true); }} style={styles.lockButton} accessibilityRole="button" accessibilityLabel="Lock app" accessibilityHint="Returns to the device security unlock screen"><Text style={styles.lockIcon}>🔒</Text></Pressable></View>
    <View style={styles.summary}><View style={[styles.stat, styles.statPrimary]}><Text style={[styles.statLabel, styles.statPrimaryLabel]}>Expired</Text><Text style={[styles.statValue, styles.statPrimaryValue]}>{documents.filter((d) => d.expires_on < today() && withinPastMonths(d.expires_on, 6)).length}</Text></View><View style={styles.stat}><Text style={styles.statLabel}>Due in 30 days</Text><Text style={styles.statValue}>{documents.filter((d) => d.expires_on >= today() && withinMonths(d.expires_on, 1) && Math.ceil((new Date(`${d.expires_on}T00:00:00`).getTime() - new Date(`${today()}T00:00:00`).getTime()) / 86400000) <= 30).length}</Text></View><View style={styles.stat}><Text style={styles.statLabel}>Family members</Text><Text style={styles.statValue}>{people.length}</Text></View></View>
    <View style={styles.sectionHeader}><View><Text style={styles.sectionTitle}>Documents</Text><Text style={styles.sectionSub}>{showAllDocuments ? 'All family documents' : 'Past expirations + next'}</Text></View><View style={styles.window}><Text style={styles.windowLabel}>{windowMonths} months</Text></View></View>
    <View style={styles.windowOptions}>{[3, 6, 9, 12].map((month) => <Pressable key={month} onPress={() => setWindowMonths(month)} style={[styles.windowChip, month === windowMonths && styles.windowChipActive]}><Text style={[styles.windowChipText, month === windowMonths && styles.windowChipTextActive]}>{month} mo</Text></Pressable>)}</View>
    <View style={styles.groupTitle}><Text style={styles.groupText}>PAST EXPIRATIONS</Text><Text style={styles.groupCount}>{expired.length}</Text></View>
    {expired.length ? expired.map(documentRow) : <Text style={styles.empty}>Nothing expired. Nice and tidy.</Text>}
    <View style={styles.groupTitle}><Text style={styles.groupText}>{showAllDocuments ? 'UPCOMING EXPIRATIONS' : `DUE IN THE NEXT ${windowMonths} MONTHS`}</Text><Text style={styles.groupCount}>{upcoming.length}</Text></View>
    {upcoming.length ? upcoming.map(documentRow) : <Text style={styles.empty}>{showAllDocuments ? 'No upcoming documents.' : 'No upcoming documents in this window.'}</Text>}
    {documents.length > 0 && <Pressable onPress={() => setShowAllDocuments(!showAllDocuments)} style={styles.viewAllButton}><Text style={styles.viewAllText}>{showAllDocuments ? 'Show expiry window' : `View all documents (${documents.length})`}</Text><Text style={styles.viewAllChevron}>{showAllDocuments ? '⌃' : '›'}</Text></Pressable>}
    {groupSection}
    <View style={styles.familySection}><View style={styles.sectionHeader}><View><Text style={styles.sectionTitle}>Your family</Text><Text style={styles.sectionSub}>All records live on this device</Text></View><Pressable style={styles.smallButton} onPress={() => { setPersonName(''); setModal('person'); }}><Text style={styles.smallButtonText}>+ Add</Text></Pressable></View><View style={styles.familyCard}>{people.map((person) => <View key={person.id} style={styles.familyRow}>{personAvatar(person.name)}<View style={{ flex: 1 }}><Text style={styles.personName}>{person.name}</Text><Text style={styles.personRole}>{person.relationship}</Text></View><Text style={styles.personDocCount}>{documents.filter((d) => d.person_id === person.id).length} docs</Text></View>)}</View></View>
  </ScrollView><Pressable style={[styles.fab, { bottom: Math.max(insets.bottom + 14, 28) }]} onPress={() => { if (!people.length) return Alert.alert('Add a family member first'); setEditingDocumentId(null); setRemoveExistingAttachment(false); setDocPerson(people.length === 1 ? people[0].id : ''); setDocGroupId(''); setCreatingGroup(false); setNewGroupName(''); setDocCategory(''); setCreatingCategory(false); setNewCategoryName(''); setDocTitle(''); setDocDate(''); setDocNumber(''); setAttachment(null); setShowDatePicker(false); setModal('document'); }}><Text style={styles.fabText}>＋</Text><Text style={styles.fabLabel}>Add document</Text></Pressable>
  <Modal visible={modal !== null} transparent animationType="slide" onRequestClose={() => { setModal(null); setEditingDocumentId(null); }}><View style={[styles.modalShade, { paddingBottom: Math.max(insets.bottom, 8) }]}><ScrollView style={styles.modal} contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 20, 40) }} keyboardShouldPersistTaps="handled"><View style={styles.modalHead}><Text style={styles.modalTitle}>{modal === 'notificationPrompt' ? 'Stay ahead of expirations' : modal === 'person' ? 'Add family member' : modal === 'documentActions' ? 'Document options' : modal === 'reminders' ? (() => { const doc = documents.find((item) => item.id === reminderDocumentId); return doc ? `${doc.title} ${doc.expires_on < today() ? 'expired' : 'expires'} ${dateLabel(doc.expires_on)}` : 'Reminder & status'; })() : modal === 'reminderSnooze' ? 'Remind me later' : editingDocumentId ? 'Edit document' : 'Add a document'}</Text><Pressable onPress={() => { setModal(null); setEditingDocumentId(null); }}><Text style={styles.close}>×</Text></Pressable></View>
    {modal === 'notificationPrompt' ? <><Text style={styles.notificationPromptText}>Turn on expiry reminders and the app icon badge, if your device supports it, to get a heads-up before documents expire. You’ll have time to renew them and avoid last-minute issues.</Text><Text style={styles.formPrivacy}>We’ll ask at most twice if reminders stay off.</Text>{notificationPromptError ? <Text style={styles.notificationPromptError}>{notificationPromptError}</Text> : null}<Pressable style={styles.button} onPress={() => void enableNotificationAccess()}><Text style={styles.buttonText}>{notificationPromptNeedsSettings ? 'Open notification settings' : 'Enable reminders'}</Text></Pressable><Pressable style={styles.cancelButton} onPress={() => setModal(null)}><Text style={styles.cancelButtonText}>Not now</Text></Pressable></> : modal === 'documentActions' ? (() => { const document = documents.find((item) => item.id === actionDocumentId); if (!document) return null; return <><Text style={styles.sectionSub}>Choose an action for “{document.title}”.</Text><Pressable style={styles.actionOption} onPress={() => { setModal(null); editDocumentRecord(document); }}><Text style={styles.actionOptionText}>Edit document</Text></Pressable><Pressable style={styles.actionOption} onPress={() => reminderActions(document)}><Text style={styles.actionOptionText}>Reminder & status</Text></Pressable><Pressable style={styles.actionOption} onPress={() => { setModal(null); confirmDeleteDocument(document); }}><Text style={[styles.actionOptionText, { color: '#a8483e' }]}>Delete document</Text></Pressable><Pressable style={styles.cancelButton} onPress={() => setModal(null)}><Text style={styles.cancelButtonText}>Cancel</Text></Pressable></>; })() : modal === 'reminders' ? renderReminderPopup() : modal === 'reminderSnooze' ? (() => { const document = documents.find((item) => item.id === reminderDocumentId); if (!document) return null; const remaining = Math.ceil((expiryDateMs(document.expires_on) - new Date(`${today()}T00:00:00`).getTime()) / 86400000); const choices = remaining > REMINDER_CONFIG.nearDueDays ? REMINDER_CONFIG.farDueSnoozeDays : REMINDER_CONFIG.nearDueSnoozeDays; return <><Text style={styles.sectionSub}>{document.title}</Text><Text style={styles.label}>Remind me in</Text><View style={styles.categoryWrap}>{choices.map((days) => <Pressable key={days} style={styles.windowChip} onPress={() => selectReminderSnooze(days)}><Text style={styles.windowChipText}>{days === 1 ? 'Tomorrow' : `${days} days`}</Text></Pressable>)}</View><Pressable style={styles.cancelButton} onPress={() => setModal(null)}><Text style={styles.cancelButtonText}>Cancel</Text></Pressable></>; })() : modal === 'person' ? <><Text style={styles.label}>Name</Text><TextInput style={styles.input} value={personName} onChangeText={setPersonName} placeholder="Family member’s name" autoCapitalize="words"/><Text style={styles.label}>Relationship</Text><TextInput style={styles.input} value={relationship} onChangeText={setRelationship} placeholder="e.g. Parent, child"/><Pressable style={styles.button} onPress={createPerson}><Text style={styles.buttonText}>Add family member</Text></Pressable></> : <><Text style={styles.label}>Document name</Text><TextInput style={styles.input} value={docTitle} onChangeText={setDocTitle} placeholder="e.g. Passport"/><Text style={styles.label}>Family member</Text><View style={styles.categoryWrap}>{people.map((person) => <Pressable key={person.id} onPress={() => setDocPerson(person.id)} style={[styles.windowChip, docPerson === person.id && styles.windowChipActive]}><Text style={[styles.windowChipText, docPerson === person.id && styles.windowChipTextActive]}>{person.name}</Text></Pressable>)}</View><Text style={styles.label}>Group <Text style={styles.optional}>optional</Text></Text><View style={styles.categoryWrap}><Pressable onPress={() => { setDocGroupId(''); setCreatingGroup(false); setNewGroupName(''); }} style={[styles.windowChip, !docGroupId && !creatingGroup && styles.windowChipActive]}><Text style={[styles.windowChipText, !docGroupId && !creatingGroup && styles.windowChipTextActive]}>No group</Text></Pressable>{groups.map((group) => <Pressable key={group.id} onPress={() => { setDocGroupId(group.id); setCreatingGroup(false); setNewGroupName(''); }} style={[styles.windowChip, docGroupId === group.id && styles.windowChipActive]}><Text style={[styles.windowChipText, docGroupId === group.id && styles.windowChipTextActive]}>{group.name}</Text></Pressable>)}<Pressable onPress={() => { setDocGroupId(''); setCreatingGroup(true); }} style={[styles.windowChip, creatingGroup && styles.windowChipActive]}><Text style={[styles.windowChipText, creatingGroup && styles.windowChipTextActive]}>+ New group</Text></Pressable></View>{creatingGroup && <View style={styles.groupNameEntry}><TextInput style={[styles.input, styles.groupNameInput]} value={newGroupName} onChangeText={setNewGroupName} placeholder="e.g. Honda City" autoCapitalize="words"/><Pressable onPress={() => { setCreatingGroup(false); setNewGroupName(''); }}><Text style={styles.removeAttachment}>Cancel</Text></Pressable></View>}<Text style={styles.label}>Category</Text><View style={styles.categoryWrap}>{PROMINENT_CATEGORIES.map((item) => <Pressable key={item.name} onPress={() => { setDocCategory(item.name); setCreatingCategory(false); setNewCategoryName(''); }} style={[styles.windowChip, !creatingCategory && docCategory === item.name && styles.windowChipActive]}><Text style={[styles.windowChipText, !creatingCategory && docCategory === item.name && styles.windowChipTextActive]}>{item.icon}  {item.name}</Text></Pressable>)}{userCategories.map((item) => <Pressable key={item} onPress={() => { setDocCategory(item); setCreatingCategory(false); setNewCategoryName(''); }} style={[styles.windowChip, !creatingCategory && docCategory === item && styles.windowChipActive]}><Text style={[styles.windowChipText, !creatingCategory && docCategory === item && styles.windowChipTextActive]}>{categoryAppearance(item).icon}  {item}</Text></Pressable>)}{userCategories.length < 3 && <Pressable onPress={() => setCreatingCategory(true)} style={[styles.windowChip, creatingCategory && styles.windowChipActive]}><Text style={[styles.windowChipText, creatingCategory && styles.windowChipTextActive]}>+ Add category</Text></Pressable>}</View>{creatingCategory && <View style={styles.groupNameEntry}><Text style={styles.newCategoryIcon}>{categoryAppearance(newCategoryName).icon}</Text><TextInput style={[styles.input, styles.groupNameInput]} value={newCategoryName} onChangeText={setNewCategoryName} placeholder="Category name" autoCapitalize="words"/><Pressable onPress={() => { setCreatingCategory(false); setNewCategoryName(''); }}><Text style={styles.removeAttachment}>Cancel</Text></Pressable></View>}<Text style={styles.label}>Expiry date <Text style={styles.optional}>required</Text></Text><View style={styles.dateEntryRow}><TextInput style={[styles.input, styles.dateInput]} value={docDate} onChangeText={setDocDate} placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation"/><Pressable style={styles.datePickerButton} onPress={openDatePicker}><Text style={styles.datePickerButtonText}>{showDatePicker ? 'Close calendar' : 'Choose date'}</Text></Pressable></View>
{showDatePicker && <View style={styles.calendar}><View style={styles.calendarHeader}>
  {showYearPicker ? <><Pressable style={styles.calendarNav} onPress={() => setYearRangeStart(yearRangeStart - 20)}><Text style={styles.calendarNavText}>‹</Text></Pressable><Text style={styles.calendarMonth}>Choose year</Text><Pressable style={styles.calendarNav} onPress={() => setYearRangeStart(yearRangeStart + 20)}><Text style={styles.calendarNavText}>›</Text></Pressable></> : <><Pressable style={styles.calendarNav} onPress={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}><Text style={styles.calendarNavText}>‹</Text></Pressable><Pressable onPress={() => { setYearRangeStart(calendarMonth.getFullYear() - 10); setShowYearPicker(true); }}><Text style={styles.calendarMonth}>{calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })} ▾</Text></Pressable><Pressable style={styles.calendarNav} onPress={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}><Text style={styles.calendarNavText}>›</Text></Pressable></>}
</View>
{showYearPicker ? <View style={styles.yearGrid}>{Array.from({ length: 21 }, (_, index) => yearRangeStart + index).map((year) => <Pressable key={year} onPress={() => { setCalendarMonth(new Date(year, calendarMonth.getMonth(), 1)); setShowYearPicker(false); }} style={[styles.yearOption, year === calendarMonth.getFullYear() && styles.calendarSelected]}><Text style={[styles.calendarDayText, year === calendarMonth.getFullYear() && styles.calendarSelectedText]}>{year}</Text></Pressable>)}</View> : <View style={styles.calendarGrid}>{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => <Text key={`${day}${index}`} style={[styles.calendarDay, styles.calendarWeekday]}>{day}</Text>)}{calendarDates.map((date, index) => date ? <Pressable key={date.toISOString()} style={[styles.calendarDay, docDate === `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` && styles.calendarSelected]} onPress={() => selectExpiryDate(date)}><Text style={[styles.calendarDayText, docDate === `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` && styles.calendarSelectedText]}>{date.getDate()}</Text></Pressable> : <View key={`blank-${index}`} style={styles.calendarDay}/>)}</View>}</View>}<Text style={styles.label}>Document file <Text style={styles.optional}>optional</Text></Text>
<Pressable style={styles.attachButton} onPress={() => Alert.alert('Add a document file', 'Choose an existing PDF or photo, or take a new photo.', [{ text: 'Choose PDF or photo', onPress: () => void chooseAttachmentFile() }, { text: 'Take a photo', onPress: () => void takePhoto() }, { text: 'Cancel', style: 'cancel' }])}><Text style={styles.attachButtonIcon}>＋</Text><Text style={styles.attachButtonText}>{attachment ? 'Replace attachment' : 'Add PDF or photo'}</Text></Pressable>
{attachment ? <View style={styles.attachmentPreview}><Text style={styles.attachmentName} numberOfLines={1}>📎 {attachment.name} · {(attachment.size / (1024 * 1024)).toFixed(1)} MB</Text><Pressable onPress={() => setAttachment(null)}><Text style={styles.removeAttachment}>Remove</Text></Pressable></View> : editingDocumentId && !removeExistingAttachment && documents.find((item) => item.id === editingDocumentId)?.attachment_name ? <View style={styles.attachmentPreview}><Text style={styles.attachmentName} numberOfLines={1}>📎 {documents.find((item) => item.id === editingDocumentId)?.attachment_name}</Text><Pressable onPress={() => setRemoveExistingAttachment(true)}><Text style={styles.removeAttachment}>Remove</Text></Pressable></View> : removeExistingAttachment ? <Text style={styles.formPrivacy}>Attachment will be removed when you save.</Text> : null}<Text style={styles.label}>Document number <Text style={styles.optional}>optional</Text></Text><TextInput style={styles.input} value={docNumber} onChangeText={setDocNumber} placeholder="Leave blank to skip"/><Pressable style={styles.button} onPress={createDocument}><Text style={styles.buttonText}>{editingDocumentId ? 'Save changes' : 'Save encrypted record'}</Text></Pressable><Text style={styles.formPrivacy}>Saved only in this device’s encrypted database.</Text></>}
  </ScrollView></View></Modal></SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f6f7f2' }, page: { padding: 22, paddingBottom: 116 }, loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#f6f7f2' }, muted: { color: MUTED },
  setup: { flex: 1, justifyContent: 'center', padding: 30 }, lock: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }, unlockButton: { alignSelf: 'stretch', marginHorizontal: 8 }, logo: { width: 54, height: 54, borderRadius: 19, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center', marginBottom: 24, overflow: 'hidden' }, logoImage: { width: 54, height: 54, borderRadius: 19 }, kicker: { color: '#829087', fontSize: 10, fontWeight: '800', letterSpacing: 1.6, marginBottom: 8 }, title: { color: INK, fontWeight: '800', fontSize: 31, letterSpacing: -1, lineHeight: 38 }, subtitle: { color: MUTED, fontSize: 14, lineHeight: 21, marginTop: 7 }, label: { color: '#58665d', fontSize: 12, fontWeight: '700', marginTop: 18, marginBottom: 7 }, input: { backgroundColor: 'white', borderColor: '#e4eae2', borderWidth: 1, borderRadius: 11, height: 47, paddingHorizontal: 13, color: INK, fontSize: 14 }, button: { backgroundColor: GREEN, borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginTop: 20 }, buttonText: { color: 'white', fontSize: 13, fontWeight: '700' }, privacy: { textAlign: 'center', color: '#89958b', fontSize: 11, marginTop: 18 }, header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 22 }, lockButton: { backgroundColor: '#e9f1e9', borderColor: '#d4e2d5', borderWidth: 1, width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, lockIcon: { fontSize: 20 }, summary: { flexDirection: 'row', gap: 9, marginBottom: 27 }, stat: { flex: 1, backgroundColor: 'white', borderColor: '#e8ece6', borderWidth: 1, borderRadius: 14, padding: 12 }, statPrimary: { backgroundColor: GREEN, borderColor: GREEN }, statLabel: { color: '#7d8981', fontSize: 10, minHeight: 24 }, statPrimaryLabel: { color: 'white' }, statValue: { color: INK, fontSize: 23, fontWeight: '800', marginTop: 3 }, statPrimaryValue: { color: 'white' }, sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, sectionTitle: { color: INK, fontSize: 18, fontWeight: '800' }, sectionSub: { color: MUTED, fontSize: 11, marginTop: 3 }, window: { backgroundColor: 'white', borderRadius: 10, borderWidth: 1, borderColor: '#e7ebe5', paddingVertical: 8, paddingHorizontal: 11 }, windowLabel: { color: '#526057', fontSize: 11, fontWeight: '700' }, windowOptions: { flexDirection: 'row', gap: 7, marginVertical: 13 }, windowChip: { backgroundColor: '#eef1ec', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20 }, windowChipActive: { backgroundColor: '#dcebe0' }, windowChipText: { color: '#718076', fontSize: 11, fontWeight: '700' }, windowChipTextActive: { color: GREEN }, groupTitle: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 17, marginBottom: 7 }, groupText: { color: '#78857b', fontSize: 10, fontWeight: '800', letterSpacing: 1 }, groupCount: { color: '#7e8b81', backgroundColor: '#e9ede7', paddingHorizontal: 7, paddingVertical: 3, overflow: 'hidden', borderRadius: 10, fontSize: 10 }, documentRow: { backgroundColor: 'white', borderWidth: 1, borderColor: '#e8ece6', borderRadius: 13, padding: 11, marginBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }, docIcon: { width: 37, height: 37, borderRadius: 12, backgroundColor: '#edf3ed', alignItems: 'center', justifyContent: 'center' }, docGlyph: { fontSize: 18, lineHeight: 22 }, docContent: { flex: 1 }, docTitle: { color: INK, fontSize: 13, fontWeight: '700' }, docMeta: { color: '#89948d', fontSize: 10, marginTop: 3 }, groupDocLabel: { color: GREEN, fontSize: 9, fontWeight: '700', marginTop: 3 }, docPerson: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 7 }, avatar: { width: 22, height: 22, backgroundColor: '#e5e9df', borderRadius: 11, alignItems: 'center', justifyContent: 'center' }, avatarText: { color: '#48644e', fontSize: 9, fontWeight: '800' }, personText: { color: '#657168', fontSize: 10, fontWeight: '600' }, docRight: { alignItems: 'flex-end', gap: 7 }, badgeWithPing: { flexDirection: 'row', alignItems: 'center', gap: 6 }, notificationPing: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' }, notificationPingRing: { position: 'absolute', width: 8, height: 8, borderRadius: 4 }, notificationPingDot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1, borderColor: 'white' }, docMenu: { width: 30, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: '#eef1ec' }, docMenuText: { color: GREEN, fontSize: 13, fontWeight: '800', letterSpacing: 1 }, docDate: { color: '#46544a', fontSize: 10, fontWeight: '700' }, badge: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 12 }, expired: { backgroundColor: '#fae9e6' }, due: { backgroundColor: '#fff2de' }, soon: { backgroundColor: '#e9f2e9' }, badgeText: { fontSize: 9, fontWeight: '800' }, expiredText: { color: '#a8483e' }, dueText: { color: '#a96c1c' }, soonText: { color: '#47754b' }, empty: { backgroundColor: 'white', color: MUTED, fontSize: 12, borderRadius: 12, padding: 17, marginBottom: 8 }, viewAllButton: { marginTop: 12, marginBottom: 4, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'white', borderWidth: 1, borderColor: '#e3e9e1', borderRadius: 11, paddingHorizontal: 15, paddingVertical: 10 }, viewAllText: { color: GREEN, fontSize: 12, fontWeight: '700' }, viewAllChevron: { color: GREEN, fontSize: 17, fontWeight: '700' }, familySection: { marginTop: 28 }, smallButton: { backgroundColor: '#e1ede3', borderRadius: 10, paddingHorizontal: 13, paddingVertical: 9 }, smallButtonText: { color: GREEN, fontSize: 11, fontWeight: '800' }, familyCard: { backgroundColor: 'white', borderColor: '#e8ece6', borderWidth: 1, borderRadius: 14, marginTop: 12, paddingHorizontal: 13 }, familyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f0f2ee' }, personName: { color: INK, fontSize: 12, fontWeight: '700' }, personRole: { color: MUTED, fontSize: 10, marginTop: 2 }, personDocCount: { color: MUTED, fontSize: 10 }, fab: { position: 'absolute', bottom: 19, left: 22, right: 22, backgroundColor: GREEN, paddingVertical: 14, borderRadius: 14, flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center', elevation: 4 }, fabText: { color: 'white', fontSize: 18, lineHeight: 20 }, fabLabel: { color: 'white', fontWeight: '800', fontSize: 13 }, modalShade: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#101b1680' }, modal: { backgroundColor: '#f9faf7', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 22, paddingBottom: 36, maxHeight: '92%' }, modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, modalTitle: { color: INK, fontSize: 20, fontWeight: '800' }, close: { color: MUTED, fontSize: 27, paddingHorizontal: 5 }, optional: { color: '#98a19a', fontSize: 10, fontWeight: '500' }, categoryWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 }, attachButton: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#b9c8b9', borderRadius: 11, backgroundColor: 'white', minHeight: 46, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 9 }, attachButtonIcon: { color: GREEN, fontSize: 18 }, attachButtonText: { color: GREEN, fontSize: 12, fontWeight: '700' }, attachmentPreview: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8, backgroundColor: '#eef3ed', borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8 }, attachmentName: { flex: 1, color: '#53655a', fontSize: 10 }, removeAttachment: { color: '#a8483e', fontWeight: '700', fontSize: 10 }, attachmentLink: { marginTop: 5 }, attachmentLinkText: { color: GREEN, fontSize: 10, fontWeight: '700' }, dateEntryRow: { flexDirection: 'row', gap: 8, alignItems: 'center' }, dateInput: { flex: 1 }, datePickerButton: { backgroundColor: '#e1ede3', paddingHorizontal: 12, height: 47, borderRadius: 11, justifyContent: 'center' }, datePickerButtonText: { color: GREEN, fontSize: 11, fontWeight: '700' }, calendar: { marginTop: 9, backgroundColor: 'white', borderWidth: 1, borderColor: '#e4eae2', borderRadius: 12, padding: 9 }, calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }, calendarNav: { width: 34, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: '#eef1ec' }, calendarNavText: { color: GREEN, fontSize: 22, lineHeight: 25 }, calendarMonth: { color: INK, fontSize: 13, fontWeight: '700' }, calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' }, yearGrid: { flexDirection: 'row', flexWrap: 'wrap', maxHeight: 224 }, yearOption: { width: '20%', height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 18 }, calendarDay: { width: '14.2857%', height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16 }, calendarWeekday: { color: MUTED, fontSize: 10, fontWeight: '700' }, calendarDayText: { color: INK, fontSize: 11 }, calendarSelected: { backgroundColor: GREEN }, calendarSelectedText: { color: 'white', fontWeight: '800' }, groupsSection: { marginTop: 28 }, groupCard: { backgroundColor: 'white', borderColor: '#e8ece6', borderWidth: 1, borderRadius: 14, marginTop: 9, overflow: 'hidden' }, groupCardHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 13 }, groupCardTitle: { color: INK, fontSize: 13, fontWeight: '800' }, groupCardMeta: { color: MUTED, fontSize: 10, marginTop: 4 }, groupChevron: { color: GREEN, fontSize: 20, fontWeight: '700', paddingHorizontal: 5 }, groupCardDocuments: { paddingHorizontal: 10, paddingBottom: 4 }, newCategoryIcon: { fontSize: 21, width: 28, textAlign: 'center' }, groupNameEntry: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }, groupNameInput: { flex: 1 }, reminderNote: { color: '#718076', backgroundColor: '#eef3ed', borderRadius: 10, padding: 11, fontSize: 11, lineHeight: 16, marginTop: 14 }, reminderNoteStrong: { color: INK, fontWeight: '800' }, notificationPromptText: { color: '#53655a', fontSize: 13, lineHeight: 20, marginTop: 17 }, notificationPromptError: { color: '#a8483e', fontSize: 11, lineHeight: 16, marginTop: 10 }, reminderOffText: { color: '#718076', fontSize: 12, fontWeight: '700' }, actionOption: { backgroundColor: 'white', borderWidth: 1, borderColor: '#e4eae2', borderRadius: 11, paddingVertical: 14, paddingHorizontal: 14, marginTop: 9 }, actionOptionText: { color: GREEN, fontSize: 13, fontWeight: '700' }, cancelButton: { alignItems: 'center', paddingVertical: 14, marginTop: 8 }, cancelButtonText: { color: GREEN, fontSize: 13, fontWeight: '700' }, formPrivacy: { color: '#89958b', fontSize: 10, textAlign: 'center', marginTop: 12 },
});


export default function App() {
  return <SafeAreaProvider><AppContent /></SafeAreaProvider>;
}
