Add-Type -AssemblyName System.Drawing
$folder = 'C:\code\kin-keep\play-store\google-ads'
$sourcePath = Join-Path $folder 'expired-dl-after-accident-source.png'
$outputPath = Join-Path $folder 'expired-dl-after-accident-portrait.png'
$source = [System.Drawing.Image]::FromFile($sourcePath)
$canvas = [System.Drawing.Bitmap]::new(1200,1500,[System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($canvas)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$scale = [Math]::Max(1200.0/$source.Width,1500.0/$source.Height)
$drawW = [int]($source.Width*$scale); $drawH = [int]($source.Height*$scale)
$g.DrawImage($source,[int]((1200-$drawW)/2),[int]((1500-$drawH)/2),$drawW,$drawH)
$cream = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(247,247,241,247))
$green = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#244F3C'))
$ink = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#18261F'))
$gold = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#D9AA39'))
$g.FillRectangle($cream,0,0,1200,440)
$g.FillRectangle($green,0,1180,1200,320)
$kicker = [System.Drawing.Font]::new('Segoe UI',21,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel)
$headline = [System.Drawing.Font]::new('Segoe UI',48,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel)
$brand = [System.Drawing.Font]::new('Segoe UI',48,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel)
$body = [System.Drawing.Font]::new('Segoe UI',29,[System.Drawing.FontStyle]::Regular,[System.Drawing.GraphicsUnit]::Pixel)
$small = [System.Drawing.Font]::new('Segoe UI',23,[System.Drawing.FontStyle]::Regular,[System.Drawing.GraphicsUnit]::Pixel)
$g.FillEllipse($gold,82,84,18,18)
$g.DrawString('ILLUSTRATIVE SCENARIO - RULES VARY BY LOCATION',$kicker,$green,116,75)
$copy = 'After a small accident, I realised my driving licence had expired. Now I am facing legal and financial trouble.'
$format = [System.Drawing.StringFormat]::new(); $format.Trimming=[System.Drawing.StringTrimming]::Word; $format.FormatFlags=[System.Drawing.StringFormatFlags]::LineLimit
$g.DrawString($copy,$headline,$ink,[System.Drawing.RectangleF]::new(80,137,1040,280),$format)
$g.DrawString('My Renewals',$brand,$cream,82,1220)
$g.DrawString('Check your driving licence expiry early.',$body,$cream,86,1290)
$g.DrawString('Track renewals and set reminders ahead.',$small,$cream,88,1350)
$canvas.Save($outputPath,[System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $source.Dispose(); $canvas.Dispose(); $cream.Dispose(); $green.Dispose(); $ink.Dispose(); $gold.Dispose(); $kicker.Dispose(); $headline.Dispose(); $brand.Dispose(); $body.Dispose(); $small.Dispose(); $format.Dispose()
Get-Item $outputPath | Select-Object FullName,Length
