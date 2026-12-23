# My Renewals

My Renewals is a local-only family expiry tracker. The MVP has no account server, analytics, cloud database, or network sync. One device owner can keep records for their spouse, children, parents, and other family members.

## Local privacy model

- Family profiles, expiry dates, and optional document numbers are stored in an SQLCipher-encrypted SQLite database.
- A random database key is kept in the device's secure key store.
- The app asks for device biometric authentication before opening an existing local profile. The device passcode fallback remains available where supported.
- No server-side login exists in this MVP. “Login” means unlocking the local profile on this device.
- Optional PDF files and document photos can be attached to a record. Attachment data is stored as a BLOB in the SQLCipher-encrypted database on this device.

## Run on a development machine

The JS packages and `pnpm-lock.yaml` are installed. For a fresh checkout, install Node.js and pnpm, then run `pnpm install`. SQLCipher needs a native development build and does not work in Expo Go. Run `pnpm exec expo prebuild`, then `pnpm exec expo run:android` or `pnpm exec expo run:ios` on a machine with the matching native toolchain.

For Android local builds, install Android Studio, Android SDK Platform 36, Android SDK Build-Tools, an emulator (or connect an Android phone), and Java 17. Local iOS builds require macOS and Xcode; on Windows, use a cloud development build or test Android.

## Product behavior

- Home shows every expired item plus items due within a configurable 3, 6, 9, or 12 month window (default 6).
- Records without an expiry date cannot be added.
- Create the device owner's profile once, then add family members and their documents.
- All dates are interpreted in the device's local timezone.

## Android backup behavior

Android backup rules exclude both the SQLCipher database and the SecureStore preferences containing its device key from cloud backup and device-to-device transfer. The app's manual backup flow creates a separate SQLCipher-encrypted database file protected by a user passphrase; it includes family profiles, renewals, groups, attachments, and app metadata. The user chooses where to save the file and can restore it on a new installation with that passphrase. Restoring replaces the current local records. The passphrase is never stored by the app and cannot be recovered if forgotten. Verify the exclusions in the final release build.
