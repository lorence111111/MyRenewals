Add-Type -AssemblyName System.Drawing
$root = 'C:\code\kin-keep\play-store'
$outDir = Join-Path $root 'google-ads'
$items = @(
  @{ key='overview'; title='Never miss a renewal'; subtitle='Dates, reminders and family renewals in one private app.'; image='WhatsApp Image 2026-12-17 at 17.36.18.jpeg'; cropHeight=1100 },
  @{ key='family'; title='Keep family renewals on track'; subtitle="See each person's renewals. Group related items together."; image='WhatsApp Image 2026-12-17 at 17.35.29 (1).jpeg'; cropHeight=1100 },
  @{ key='reminders'; title='Plan ahead with reminders'; subtitle='Choose reminder plans that fit each renewal.'; image='WhatsApp Image 2026-12-17 at 17.35.28.jpeg'; cropHeight=700 }
)
$sizes = @(@{name='landscape';w=1200;h=628},@{name='square';w=1200;h=1200},@{name='portrait';w=1200;h=1500})
function Rounded([single]$x,[single]$y,[single]$w,[single]$h,[single]$r) {
  $p=[System.Drawing.Drawing2D.GraphicsPath]::new(); [void]$p.AddArc($x,$y,2*$r,2*$r,180,90); [void]$p.AddArc($x+$w-2*$r,$y,2*$r,2*$r,270,90); [void]$p.AddArc($x+$w-2*$r,$y+$h-2*$r,2*$r,2*$r,0,90); [void]$p.AddArc($x,$y+$h-2*$r,2*$r,2*$r,90,90); $p.CloseFigure(); return ,$p
}
function TextBlock($g,[string]$s,$font,$brush,[single]$x,[single]$y,[single]$w,[single]$h) { $f=[System.Drawing.StringFormat]::new(); $f.Trimming='Word'; $g.DrawString($s,$font,$brush,[System.Drawing.RectangleF]::new($x,$y,$w,$h),$f); $f.Dispose() }
$cream=[System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#F7F7F1')); $ink=[System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#18261F')); $green=[System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#244F3C')); $sage=[System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#E3EEE5')); $muted=[System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#637267')); $gold=[System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#D9AA39'))
foreach($item in $items) {
  $src=[System.Drawing.Image]::FromFile((Join-Path $root $item.image)); $cropY=110; $cropH=[Math]::Min($item.cropHeight,$src.Height-$cropY-60); $shot=[System.Drawing.Bitmap]::new(568,$cropH); $sg=[System.Drawing.Graphics]::FromImage($shot); $sg.InterpolationMode='HighQualityBicubic'; $sg.DrawImage($src,[System.Drawing.Rectangle]::new(0,0,568,$cropH),[System.Drawing.Rectangle]::new(36,$cropY,568,$cropH),[System.Drawing.GraphicsUnit]::Pixel); $sg.Dispose(); $src.Dispose()
  foreach($size in $sizes) {
    $w=$size.w; $h=$size.h; $bmp=[System.Drawing.Bitmap]::new($w,$h); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode='AntiAlias'; $g.InterpolationMode='HighQualityBicubic'; $g.TextRenderingHint='AntiAliasGridFit'; $g.FillRectangle($cream,0,0,$w,$h); $g.FillEllipse($sage,($w*.72),(-$h*.18),($w*.55),($h*.4))
    $k=[System.Drawing.Font]::new('Segoe UI',24,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel); $head=[System.Drawing.Font]::new('Segoe UI',62,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel); $body=[System.Drawing.Font]::new('Segoe UI',28,[System.Drawing.FontStyle]::Regular,[System.Drawing.GraphicsUnit]::Pixel); $tag=[System.Drawing.Font]::new('Segoe UI',25,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel)
    if($size.name -eq 'landscape') {
      $g.FillEllipse($gold,70,63,15,15); TextBlock $g 'MY RENEWALS' $k $green 96 57 430 38; TextBlock $g $item.title $head $ink 70 137 525 150; TextBlock $g $item.subtitle $body $muted 74 310 500 100; TextBlock $g 'Track dates. Stay ready.' $tag $green 74 520 500 44
      $sw=335; $sh=[int]($shot.Height*$sw/$shot.Width); if($sh -gt 570){$sh=570;$sw=[int]($sh*$shot.Width/$shot.Height)}; $sx=800;$sy=25;$frame=Rounded ($sx-12) ($sy-12) ($sw+24) ($sh+24) 36;$g.FillPath($green,$frame);$screen=Rounded $sx $sy $sw $sh 27;$g.SetClip($screen);$g.DrawImage($shot,$sx,$sy,$sw,$sh);$g.ResetClip();$screen.Dispose();$frame.Dispose()
    } elseif($size.name -eq 'square') {
      $g.FillEllipse($gold,76,70,16,16); TextBlock $g 'MY RENEWALS' $k $green 105 63 600 42; TextBlock $g $item.title $head $ink 76 140 1045 90; TextBlock $g $item.subtitle $body $muted 80 245 1040 76
      $sw=625;$sh=[int]($shot.Height*$sw/$shot.Width);if($sh -gt 755){$sh=755;$sw=[int]($sh*$shot.Width/$shot.Height)};$sx=[int](($w-$sw)/2);$sy=365;$frame=Rounded ($sx-15) ($sy-15) ($sw+30) ($sh+30) 42;$g.FillPath($green,$frame);$screen=Rounded $sx $sy $sw $sh 30;$g.SetClip($screen);$g.DrawImage($shot,$sx,$sy,$sw,$sh);$g.ResetClip();$screen.Dispose();$frame.Dispose();TextBlock $g 'Your next renewal, in view.' $tag $green 76 1107 1045 48
    } else {
      $g.FillEllipse($gold,78,72,16,16); TextBlock $g 'MY RENEWALS' $k $green 108 65 600 44; TextBlock $g $item.title $head $ink 78 150 1040 164; TextBlock $g $item.subtitle $body $muted 82 340 1020 95
      $sw=650;$sh=[int]($shot.Height*$sw/$shot.Width);if($sh -gt 930){$sh=930;$sw=[int]($sh*$shot.Width/$shot.Height)};$sx=[int](($w-$sw)/2);$sy=500;$frame=Rounded ($sx-17) ($sy-17) ($sw+34) ($sh+34) 48;$g.FillPath($green,$frame);$screen=Rounded $sx $sy $sw $sh 34;$g.SetClip($screen);$g.DrawImage($shot,$sx,$sy,$sw,$sh);$g.ResetClip();$screen.Dispose();$frame.Dispose();TextBlock $g 'Simple, private renewal tracking.' $tag $green 78 1385 1040 50
    }
    $bmp.Save((Join-Path $outDir ("$($item.key)-$($size.name).png")),[System.Drawing.Imaging.ImageFormat]::Png);$g.Dispose();$bmp.Dispose();$k.Dispose();$head.Dispose();$body.Dispose();$tag.Dispose()
  }
  $shot.Dispose()
}
Get-ChildItem $outDir -Filter '*.png' | Select-Object Name,Length
