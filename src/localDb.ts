import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import type { ReminderStatus } from './reminderConfig';

const DATABASE = 'kinkeep.db';
const KEY_NAME = 'kinkeep.database-key.v1';
const BACKUP_FORMAT_VERSION = 1;
let database: SQLite.SQLiteDatabase | null = null;

export type Person = { id: string; name: string; relationship: string };
export type DocumentGroup = { id: string; name: string; document_count: number };
export type DocumentRecord = {
  id: string;
  created_at: string;
  person_id: string;
  person_name: string;
  title: string;
  identifier: string | null;
  expires_on: string;
  attachment_name: string | null;
  attachment_mime: string | null;
  attachment_size: number | null;
  reminder_status: ReminderStatus;
  reminders_enabled: number;
  snooze_days: number | null;
  snooze_until: string | null;
  reminder_plan_days: string | null;
  group_id: string | null;
  group_name: string | null;
};

export type DocumentAttachment = { name: string; mimeType: string; size: number; bytes: Uint8Array };

function toHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function initializeLocalStore() {
  let key = await SecureStore.getItemAsync(KEY_NAME);
  let createdKey = false;
  if (!key) {
    key = toHex(await Crypto.getRandomBytesAsync(32));
    await SecureStore.setItemAsync(KEY_NAME, key, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    createdKey = true;
  }

  const db = await SQLite.openDatabaseAsync(DATABASE);
  // The key is generated locally as hex, so it contains no SQL characters.
  await db.execAsync(`PRAGMA key = '${key}';`);
  const cipher = await db.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version;');
  if (!cipher?.cipher_version) {
    await db.closeAsync();
    if (createdKey) await SecureStore.deleteItemAsync(KEY_NAME);
    throw new Error('Encrypted database support is missing. Build My Renewals with SQLCipher enabled; do not use Expo Go.');
  }
  try {
    // Validate the key before touching the schema. With a missing key this fails
    // closed instead of replacing or deleting an existing encrypted database.
    await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM sqlite_master;');
  } catch {
    await db.closeAsync();
    if (createdKey) await SecureStore.deleteItemAsync(KEY_NAME);
    throw new Error('Could not unlock the existing encrypted database. The local records were left untouched.');
  }
  await db.execAsync(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      owner_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      relationship TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS document_groups (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS app_metadata (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY NOT NULL,
      person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      identifier TEXT,
      expires_on TEXT NOT NULL,
      group_id TEXT REFERENCES document_groups(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS documents_expiry_idx ON documents(expires_on);
  `);
  const documentColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(documents);');
  if (!documentColumns.some((column) => column.name === 'attachment_name')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN attachment_name TEXT;');
  }
  if (!documentColumns.some((column) => column.name === 'attachment_mime')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN attachment_mime TEXT;');
  }
  if (!documentColumns.some((column) => column.name === 'attachment_size')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN attachment_size INTEGER;');
  }
  if (!documentColumns.some((column) => column.name === 'attachment')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN attachment BLOB;');
  }
  if (!documentColumns.some((column) => column.name === 'reminder_status')) {
    await db.execAsync("ALTER TABLE documents ADD COLUMN reminder_status TEXT NOT NULL DEFAULT 'NO_ACTION';");
  }
  if (!documentColumns.some((column) => column.name === 'reminders_enabled')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN reminders_enabled INTEGER NOT NULL DEFAULT 1;');
  }
  if (!documentColumns.some((column) => column.name === 'snooze_days')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN snooze_days INTEGER;');
  }
  if (!documentColumns.some((column) => column.name === 'snooze_until')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN snooze_until TEXT;');
  }
  if (!documentColumns.some((column) => column.name === 'reminder_plan_days')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN reminder_plan_days TEXT;');
  }
  if (!documentColumns.some((column) => column.name === 'group_id')) {
    await db.execAsync('ALTER TABLE documents ADD COLUMN group_id TEXT REFERENCES document_groups(id) ON DELETE SET NULL;');
  }
  database = db;
  return db;
}

function db() {
  if (!database) throw new Error('Local database is not open.');
  return database;
}

function quoteSqlString(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

async function openBackupDatabase(name: string, directory: string, passphrase: string) {
  const backup = await SQLite.openDatabaseAsync(name, { useNewConnection: true }, directory);
  try {
    await backup.execAsync(`PRAGMA key = ${quoteSqlString(passphrase)};`);
    const cipher = await backup.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version;');
    if (!cipher?.cipher_version) throw new Error('Encrypted backup support is unavailable in this build.');
    return backup;
  } catch (error) {
    await backup.closeAsync();
    throw error;
  }
}

export async function createEncryptedBackupDatabase(name: string, directory: string, passphrase: string) {
  if (!passphrase || passphrase.trim().length < 12) throw new Error('Use a backup passphrase with at least 12 non-space characters.');
  const target = await openBackupDatabase(name, directory, passphrase);
  try {
    await db().execAsync('PRAGMA wal_checkpoint(FULL);');
    await SQLite.backupDatabaseAsync({ sourceDatabase: db(), destDatabase: target });
    await target.execAsync(`PRAGMA user_version = ${BACKUP_FORMAT_VERSION}; PRAGMA wal_checkpoint(TRUNCATE);`);
    const integrity = await target.getFirstAsync<{ quick_check: string }>('PRAGMA quick_check;');
    if (integrity?.quick_check !== 'ok') throw new Error('Could not verify the backup snapshot.');
  } finally {
    await target.closeAsync();
  }
}

export async function restoreEncryptedBackupDatabase(name: string, directory: string, passphrase: string) {
  if (!passphrase || passphrase.trim().length < 12) throw new Error('Enter the backup passphrase with at least 12 non-space characters.');
  const source = await openBackupDatabase(name, directory, passphrase);
  try {
    let integrity: { quick_check: string } | null;
    try {
      integrity = await source.getFirstAsync<{ quick_check: string }>('PRAGMA quick_check;');
    } catch {
      throw new Error('Could not open this backup. Check that the passphrase is correct and the file is valid.');
    }
    if (integrity?.quick_check !== 'ok') throw new Error('This backup is damaged or the passphrase is incorrect.');
    const version = await source.getFirstAsync<{ user_version: number }>('PRAGMA user_version;');
    if (version?.user_version !== BACKUP_FORMAT_VERSION) throw new Error('This backup format is not supported by this app version.');
    const profile = await source.getFirstAsync<{ owner_name: string }>('SELECT owner_name FROM profile WHERE id = 1;');
    const owner = await source.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM people WHERE relationship = 'Me';");
    if (!profile?.owner_name || !owner?.count) throw new Error('This file does not contain a valid My Renewals backup.');
    const documents = await source.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM documents;');
    await SQLite.backupDatabaseAsync({ sourceDatabase: source, destDatabase: db() });
    const restoredIntegrity = await db().getFirstAsync<{ quick_check: string }>('PRAGMA quick_check;');
    if (restoredIntegrity?.quick_check !== 'ok') throw new Error('The restored data could not be verified.');
    return { ownerName: profile.owner_name, renewalCount: documents?.count ?? 0 };
  } finally {
    await source.closeAsync();
  }
}

export async function getOwner() {
  return db().getFirstAsync<{ owner_name: string }>('SELECT owner_name FROM profile WHERE id = 1;');
}

export async function saveOwner(name: string) {
  await db().runAsync('INSERT OR REPLACE INTO profile (id, owner_name) VALUES (1, ?);', name.trim());
}

export async function listPeople(): Promise<Person[]> {
  return db().getAllAsync<Person>('SELECT id, name, relationship FROM people ORDER BY name COLLATE NOCASE;');
}

export async function getNotificationPromptCount(): Promise<number> {
  const setting = await db().getFirstAsync<{ value: string }>(
    "SELECT value FROM app_metadata WHERE key = 'notification_prompt_count';",
  );
  const count = Number(setting?.value ?? 0);
  return Number.isFinite(count) ? count : 0;
}

export async function recordNotificationPrompt() {
  const count = await getNotificationPromptCount();
  await db().runAsync(
    "INSERT OR REPLACE INTO app_metadata (key, value) VALUES ('notification_prompt_count', ?);",
    String(count + 1),
  );
}

export async function listDocumentGroups(): Promise<DocumentGroup[]> {
  return db().getAllAsync<DocumentGroup>(
    `SELECT g.id, g.name, COUNT(d.id) AS document_count
     FROM document_groups g JOIN documents d ON d.group_id = g.id
     GROUP BY g.id, g.name ORDER BY g.name COLLATE NOCASE;`,
  );
}

export async function createOrGetDocumentGroup(name: string) {
  const cleanName = name.trim();
  if (!cleanName) return null;
  const existing = await db().getFirstAsync<{ id: string }>(
    'SELECT id FROM document_groups WHERE name = ? COLLATE NOCASE;', cleanName,
  );
  if (existing) return existing.id;
  const id = Crypto.randomUUID();
  await db().runAsync('INSERT INTO document_groups (id, name) VALUES (?, ?);', id, cleanName);
  return id;
}

async function removeUnusedDocumentGroups() {
  await db().runAsync('DELETE FROM document_groups WHERE id NOT IN (SELECT group_id FROM documents WHERE group_id IS NOT NULL);');
}

export async function addPerson(name: string, relationship: string) {
  await db().runAsync('INSERT INTO people (id, name, relationship) VALUES (?, ?, ?);', Crypto.randomUUID(), name.trim(), relationship.trim());
}

export async function updatePerson(id: string, name: string, relationship: string) {
  await db().withTransactionAsync(async () => {
    const person = await db().getFirstAsync<Person>('SELECT id, name, relationship FROM people WHERE id = ?', id);
    if (!person) throw new Error('Family member not found.');
    await db().runAsync('UPDATE people SET name = ?, relationship = ? WHERE id = ?', name.trim(), person.relationship === 'Me' ? 'Me' : relationship.trim(), id);
    if (person.relationship === 'Me') await db().runAsync('UPDATE profile SET owner_name = ? WHERE id = 1', name.trim());
  });
}

export async function deletePerson(id: string) {
  await db().withTransactionAsync(async () => {
    const person = await db().getFirstAsync<Person>('SELECT id, name, relationship FROM people WHERE id = ?', id);
    if (!person || person.relationship === 'Me') throw new Error('The device owner cannot be deleted.');
    await db().runAsync('DELETE FROM people WHERE id = ?', id);
  });
}

export async function listDocuments(): Promise<DocumentRecord[]> {
  return db().getAllAsync<DocumentRecord>(
    `SELECT d.id, d.created_at, d.person_id, p.name AS person_name, d.title, d.identifier, d.expires_on,
            d.attachment_name, d.attachment_mime, d.attachment_size,
            d.reminder_status, d.reminders_enabled, d.snooze_days, d.snooze_until, d.reminder_plan_days,
            d.group_id, g.name AS group_name
     FROM documents d JOIN people p ON p.id = d.person_id
     LEFT JOIN document_groups g ON g.id = d.group_id
     ORDER BY d.expires_on ASC;`,
  );
}

export async function setDocumentReminder(id: string, values: {
  reminder_status?: ReminderStatus;
  reminders_enabled?: boolean;
  snooze_days?: number | null;
  snooze_until?: string | null;
  reminder_plan_days?: string | null;
}) {
  const sets: string[] = [];
  const args: Array<string | number | null> = [];
  if (values.reminder_status !== undefined) { sets.push('reminder_status = ?'); args.push(values.reminder_status); }
  if (values.reminders_enabled !== undefined) { sets.push('reminders_enabled = ?'); args.push(values.reminders_enabled ? 1 : 0); }
  if (values.snooze_days !== undefined) { sets.push('snooze_days = ?'); args.push(values.snooze_days); }
  if (values.snooze_until !== undefined) { sets.push('snooze_until = ?'); args.push(values.snooze_until); }
  if (values.reminder_plan_days !== undefined) { sets.push('reminder_plan_days = ?'); args.push(values.reminder_plan_days); }
  if (sets.length) await db().runAsync(`UPDATE documents SET ${sets.join(', ')} WHERE id = ?;`, ...args, id);
}

export async function addDocument(input: {
  id: string;
  person_id: string;
  title: string;
  identifier: string | null;
  expires_on: string;
  group_id?: string | null;
  reminder_plan_days?: string | null;
  attachment?: DocumentAttachment | null;
}) {
  await db().runAsync(
    `INSERT INTO documents
      (id, person_id, title, identifier, expires_on, group_id, attachment_name, attachment_mime, attachment_size, attachment, reminder_plan_days)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    input.id, input.person_id, input.title.trim(), input.identifier?.trim() || null,
    input.expires_on, input.group_id ?? null, input.attachment?.name ?? null, input.attachment?.mimeType ?? null,
    input.attachment?.size ?? null, input.attachment?.bytes ?? null, input.reminder_plan_days ?? null,
  );
}

export async function getDocumentAttachment(id: string) {
  return db().getFirstAsync<{ name: string; mimeType: string; size: number; bytes: Uint8Array }>(
    'SELECT attachment_name AS name, attachment_mime AS mimeType, attachment_size AS size, attachment AS bytes FROM documents WHERE id = ? AND attachment IS NOT NULL;',
    id,
  );
}
export async function updateDocument(input: {
  id: string;
  person_id: string;
  title: string;
  identifier: string | null;
  expires_on: string;
  group_id?: string | null;
  reminder_plan_days?: string | null;
  attachment?: DocumentAttachment | null;
  removeAttachment?: boolean;
}) {
  const database = db();
  await database.runAsync(
    'UPDATE documents SET person_id = ?, title = ?, identifier = ?, expires_on = ?, group_id = ?, reminder_plan_days = ? WHERE id = ?;',
    input.person_id, input.title.trim(), input.identifier?.trim() || null, input.expires_on, input.group_id ?? null, input.reminder_plan_days ?? null, input.id,
  );
  if (input.attachment) {
    await database.runAsync(
      'UPDATE documents SET attachment_name = ?, attachment_mime = ?, attachment_size = ?, attachment = ? WHERE id = ?;',
      input.attachment.name, input.attachment.mimeType, input.attachment.size, input.attachment.bytes, input.id,
    );
  } else if (input.removeAttachment) {
    await database.runAsync(
      'UPDATE documents SET attachment_name = NULL, attachment_mime = NULL, attachment_size = NULL, attachment = NULL WHERE id = ?;',
      input.id,
    );
  }
  await removeUnusedDocumentGroups();
}

export async function deleteDocument(id: string) {
  await db().runAsync('DELETE FROM documents WHERE id = ?;', id);
  await removeUnusedDocumentGroups();
}
