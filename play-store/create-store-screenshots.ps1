Add-Type -AssemblyName System.Drawing
$root = 'C:\code\kin-keep\play-store'
$outDir = Join-Path $root 'store-screenshots'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$bgPath = Join-Path $root 'promo-background.png'

function New-RoundedPath([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  [void]$p.AddArc($x, $y, $r*2, $r*2, 180, 90)
  [void]$p.AddArc($x+$w-$r*2, $y, $r*2, $r*2, 270, 90)
  [void]$p.AddArc($x+$w-$r*2, $y+$h-$r*2, $r*2, $r*2, 0, 90)
  [void]$p.AddArc($x, $y+$h-$r*2, $r*2, $r*2, 90, 90)
  $p.CloseFigure()
  return ,$p
}

$slides = @(
  [pscustomobject]@{ Source='WhatsApp Image 2026-12-17 at 17.36.18.jpeg'; File='01-all-renewals.png'; Title='All renewals, in one place'; Subtitle='See past expirations and what is coming up.'; CropTop=54 },
  [pscustomobject]@{ Source='WhatsApp Image 2026-12-17 at 17.36.17.jpeg'; File='02-expiry-window.png'; Title='Know what is due next'; Subtitle='Choose an expiry window that works for you.'; CropTop=54 },
  [pscustomobject]@{ Source='WhatsApp Image 2026-12-17 at 17.35.31.jpeg'; File='03-by-family-member.png'; Title='View renewals by person'; Subtitle='Open a family member tab to see their renewals.'; CropTop=54 },
  [pscustomobject]@{ Source='WhatsApp Image 2026-12-17 at 17.35.29 (1).jpeg'; File='04-related-groups.png'; Title='Keep related renewals together'; Subtitle='Group vehicle RC, PUC and insurance.'; CropTop=112 },
  [pscustomobject]@{ Source='WhatsApp Image 2026-12-17 at 17.35.28.jpeg'; File='05-reminder-status.png'; Title='Set a status and reminder'; Subtitle='See the next reminder and choose what to do.'; CropTop=54 },
  [pscustomobject]@{ Source='WhatsApp Image 2026-12-17 at 17.36.20.jpeg'; File='06-optional-reminders.png'; Title='Reminders are optional'; Subtitle='Enable local notifications when you are ready.'; CropTop=54 }
)

$bg = [System.Drawing.Image]::FromFile($bgPath)
foreach ($slide in $slides) {
  $sourcePath = Join-Path $root $slide.Source
  $source = [System.Drawing.Image]::FromFile($sourcePath)
  $cropTop = [int]$slide.CropTop
  $cropBottom = [Math]::Min(1324, $source.Height-60)
  $cropHeight = $cropBottom - $cropTop
  $crop = New-Object System.Drawing.Bitmap($source.Width, $cropHeight, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $cg = [System.Drawing.Graphics]::FromImage($crop)
  $cg.DrawImage($source, [System.Drawing.Rectangle]::new(0,0,$source.Width,$cropHeight), [System.Drawing.Rectangle]::new(0,$cropTop,$source.Width,$cropHeight), [System.Drawing.GraphicsUnit]::Pixel)
  $cg.Dispose(); $source.Dispose()

  $canvas = New-Object System.Drawing.Bitmap(1080,1920,[System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($canvas)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.DrawImage($bg,0,0,1080,1920)

  $headerPath = New-RoundedPath 42 45 996 258 30
  $headerBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(244,36,79,60))
  $g.FillPath($headerBrush,$headerPath)
  $kickerFont = New-Object System.Drawing.Font('Segoe UI',19,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel)
  $titleFontSize = 49
  do {
    $titleFont = New-Object System.Drawing.Font('Segoe UI',$titleFontSize,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel)
    $titleSize = $g.MeasureString($slide.Title,$titleFont)
    if ($titleSize.Width -gt 920) { $titleFont.Dispose(); $titleFontSize -= 2 }
  } while ($titleSize.Width -gt 920 -and $titleFontSize -gt 36)
  $subtitleFont = New-Object System.Drawing.Font('Segoe UI',23,[System.Drawing.FontStyle]::Regular,[System.Drawing.GraphicsUnit]::Pixel)
  $creamBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(250,247,237))
  $sageBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(207,224,211))
  $goldBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(221,174,62))
  $g.DrawString('MY RENEWALS',$kickerFont,$sageBrush,76,74)
  $g.DrawString($slide.Title,$titleFont,$creamBrush,76,112)
  $g.DrawString($slide.Subtitle,$subtitleFont,$sageBrush,78,190)
  $g.FillEllipse($goldBrush,78,256,12,12)
  $g.FillRectangle($goldBrush,98,260,60,4)

  $screenW = 744
  $screenH = [int][Math]::Round($screenW * $crop.Height / $crop.Width)
  $screenX = [int]((1080-$screenW)/2)
  $screenY = 350
  $frameX = $screenX-18; $frameY=$screenY-18; $frameW=$screenW+36; $frameH=$screenH+36
  $shadowPath = New-RoundedPath ($frameX+4) ($frameY+11) $frameW $frameH 48
  $shadowBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(46,14,35,27))
  $g.FillPath($shadowBrush,$shadowPath)
  $framePath = New-RoundedPath $frameX $frameY $frameW $frameH 48
  $frameBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255,28,59,47))
  $g.FillPath($frameBrush,$framePath)
  $screenPath = New-RoundedPath $screenX $screenY $screenW $screenH 34
  $g.SetClip($screenPath)
  $g.DrawImage($crop,$screenX,$screenY,$screenW,$screenH)
  $g.ResetClip()
  $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(115,255,255,255),2)
  $g.DrawPath($borderPen,$screenPath)

  $canvas.Save((Join-Path $outDir $slide.File),[System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $canvas.Dispose(); $crop.Dispose(); $bg.Dispose()
  $bg = [System.Drawing.Image]::FromFile($bgPath)
  $headerPath.Dispose(); $headerBrush.Dispose(); $kickerFont.Dispose(); $titleFont.Dispose(); $subtitleFont.Dispose(); $creamBrush.Dispose(); $sageBrush.Dispose(); $goldBrush.Dispose(); $shadowPath.Dispose(); $shadowBrush.Dispose(); $framePath.Dispose(); $frameBrush.Dispose(); $screenPath.Dispose(); $borderPen.Dispose()
}
$bg.Dispose()
Get-ChildItem $outDir | Select-Object Name,Length

