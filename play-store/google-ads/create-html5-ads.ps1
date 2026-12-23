$ErrorActionPreference = 'Stop'
$root = 'C:\code\kin-keep\play-store\google-ads'
$out = Join-Path $root 'html5'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$ads = @(
  @{ Name='passport-expiry-story'; Image='passport-expired-trip-portrait.png'; Alt='Illustrative passport expiry travel scenario' },
  @{ Name='vehicle-late-fine-story'; Image='vehicle-expiry-fine-portrait.png'; Alt='Illustrative vehicle renewal and late fine scenario' },
  @{ Name='forget-reminder'; Image='forget-reminder-portrait.png'; Alt='My Renewals reminder creative' },
  @{ Name='vehicle-documents-at-hand'; Image='vehicle-docs-roadside-portrait.png'; Alt='Vehicle documents shown on a phone during a roadside check' },
  @{ Name='expired-driving-licence-story'; Image='expired-dl-after-accident-portrait.png'; Alt='Illustrative expired driving licence scenario after a minor accident' }
)
foreach ($ad in $ads) {
  $folder = Join-Path $out $ad.Name
  New-Item -ItemType Directory -Force -Path $folder | Out-Null
  Copy-Item -LiteralPath (Join-Path $root $ad.Image) -Destination (Join-Path $folder 'creative.png') -Force
  $html = @"
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <meta name="ad.orientation" content="portrait">
  <title>My Renewals</title>
  <style>
    html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; background: #F7F7F1; }
    body { display: flex; align-items: center; justify-content: center; }
    .creative { display: block; width: 100%; height: 100%; object-fit: contain; }
  </style>
</head>
<body>
  <img class="creative" src="creative.png" alt="$($ad.Alt)">
</body>
</html>
"@
  $indexPath = Join-Path $folder 'index.html'
  [System.IO.File]::WriteAllText($indexPath, $html, [System.Text.UTF8Encoding]::new($false))
  $zipPath = Join-Path $out ($ad.Name + '.zip')
  Compress-Archive -LiteralPath @($indexPath,(Join-Path $folder 'creative.png')) -DestinationPath $zipPath -Force
}
$readme = @'
My Renewals HTML5 App campaign assets

Each ZIP below is a separate portrait HTML5 asset bundle. Upload each individual ZIP in Google Ads; do not upload the outer convenience ZIP.

- passport-expiry-story.zip
- vehicle-late-fine-story.zip
- forget-reminder.zip
- vehicle-documents-at-hand.zip
- expired-driving-licence-story.zip

These bundles use a local PNG and a responsive HTML page with the required portrait orientation tag. Google allows HTML5 assets for Android App install campaigns, subject to account eligibility. Run each ZIP through Google's HTML5 Validator before uploading. Each individual ZIP must remain at or below 5 MB.
'@
[System.IO.File]::WriteAllText((Join-Path $out 'README.txt'), $readme, [System.Text.UTF8Encoding]::new($false))
$zips = Get-ChildItem $out -Filter '*.zip' | Select-Object -ExpandProperty FullName
$convenience = Join-Path $out 'My-Renewals-HTML5-Ads.zip'
Compress-Archive -LiteralPath (@($zips) + (Join-Path $out 'README.txt')) -DestinationPath $convenience -Force
Get-ChildItem $out -Filter '*.zip' | Select-Object Name,Length
