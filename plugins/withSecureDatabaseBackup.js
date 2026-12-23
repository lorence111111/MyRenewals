const fs = require('node:fs/promises');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const backupRules = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
  <exclude domain="sharedpref" path="SecureStore" />
  <exclude domain="database" path="." />
</full-backup-content>
`;

const extractionRules = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="sharedpref" path="SecureStore" />
    <exclude domain="database" path="." />
  </cloud-backup>
  <device-transfer>
    <exclude domain="sharedpref" path="SecureStore" />
    <exclude domain="database" path="." />
  </device-transfer>
</data-extraction-rules>
`;

module.exports = function withSecureDatabaseBackup(config) {
  config = withAndroidManifest(config, (modConfig) => {
    const application = modConfig.modResults.manifest.application?.[0];
    if (application) {
      application.$['android:allowBackup'] = 'true';
      application.$['android:fullBackupContent'] = '@xml/secure_store_backup_rules';
      application.$['android:dataExtractionRules'] = '@xml/secure_store_data_extraction_rules';
    }
    return modConfig;
  });

  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const xmlDir = path.join(modConfig.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      await fs.mkdir(xmlDir, { recursive: true });
      await fs.writeFile(path.join(xmlDir, 'secure_store_backup_rules.xml'), backupRules, 'utf8');
      await fs.writeFile(path.join(xmlDir, 'secure_store_data_extraction_rules.xml'), extractionRules, 'utf8');
      return modConfig;
    },
  ]);
};
