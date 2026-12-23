# Google Play Store package — My Renewals

## Store identity

- **App title:** My Renewals (11/30 characters)
- **Package:** `com.jeevajala.renewals`
- **Suggested category:** Productivity
- **Price at launch:** Free
- **Ads:** No
- **Target audience:** Adults managing personal/family renewals; do not mark the app as child-directed unless that becomes an intentional product decision.

## Short description (77/80 characters)

Track family expirations, organize renewals, get private on-device reminders.

## Full description

Keep important renewals in view with My Renewals, a simple tracker for expiry dates and reminders.

Track passports, driving licences, vehicle registrations, insurance policies, certificates and other renewals. Keep records for yourself and family members, and group related items such as a car’s registration, insurance and pollution certificate.

See expired renewals and upcoming due dates together. Choose app-suggested reminder plans or customize the schedule. Update a renewal’s status as you make progress, and use local notifications to stay aware of dates you choose to track.

Add a reference number when useful, and attach a photo or PDF of a renewal record. These details are optional.

**Designed for on-device use**

- Renewal details and attachments are stored in an encrypted local database.
- Unlock your local profile using your device’s security.
- Notifications are scheduled on your device and use generic wording for privacy.
- This version has no My Renewals account or cloud sync.

My Renewals helps you organize dates; it does not renew documents or replace official advice from the issuing organization. Check the relevant authority or provider for renewal requirements.

## Store graphics

- `app-icon-512.png`: Play Store app icon, 512×512 PNG, 32-bit RGBA, under 1 MB.
- `feature-graphic.png`: feature graphic, 1024×500 PNG, 24-bit RGB (no alpha).

## Still needed for Play Console

1. **Real app screenshots:** capture 2–8 phone screenshots from the release build. Use genuine screens from the app, with realistic sample data and no real personal information. The feature graphic is not a substitute for screenshots.
2. **Privacy policy URL and in-app link:** publish `PRIVACY-POLICY-DRAFT.md` at a public HTTPS URL, replace its contact placeholder, and add an accessible privacy-policy link in the app before release.
3. **Developer contact email:** required by Play Console. Add the support address you want users to see.
4. Complete the Data safety form, content rating questionnaire, app access/reviewer instructions, target audience, and all policy declarations using the final release build and its actual backup/network behavior.
5. Upload a signed Android App Bundle (`.aab`) and configure the Play App Signing/release track in Play Console.

Google Play currently documents a 30-character app name, 80-character short description, and 4,000-character full description. Check the current console checklist before submission.


## Build notes

- The current merged Android debug manifest targets API 36. Google Play's current requirement for new Android apps is API 36 or higher; recheck the final release AAB in Play Console.
- EAS production build command: pnpm exec eas build --platform android --profile production (then submit the signed AAB through Play Console or EAS Submit).
- App version is currently 0.1.0. EAS uses remote versioning and production auto-increment, so let EAS manage the uploaded version code.


Android backup is configured to exclude the renewal database and SecureStore key from cloud backup and device transfer. Verify the built release manifest and backup XML before submission; users will not be able to restore or transfer records through Android backup.
