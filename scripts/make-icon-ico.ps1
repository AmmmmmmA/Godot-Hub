# 把 build/icon-{16,24,32,48,64,128,256}.png 合成多尺寸 build/icon.ico
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$pngs = @()
foreach ($s in $sizes) {
  $path = Join-Path $root "build\icon-$s.png"
  if (-not (Test-Path $path)) { throw "缺少 $path，请先跑 scripts/raster-icon.mjs" }
  $pngs += , ([System.IO.File]::ReadAllBytes($path))
}

$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($ms)
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]
  $len = $pngs[$i].Length
  $dim = if ($s -ge 256) { 0 } else { $s }
  $bw.Write([Byte]$dim)
  $bw.Write([Byte]$dim)
  $bw.Write([Byte]0)
  $bw.Write([Byte]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]32)
  $bw.Write([UInt32]$len)
  $bw.Write([UInt32]$offset)
  $offset += $len
}
foreach ($png in $pngs) { $bw.Write($png) }
$bw.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $root 'build\icon.ico'), $ms.ToArray())
$bw.Dispose()
$ms.Dispose()
Write-Host "build\icon.ico 已生成（$($sizes.Count) 个尺寸）"
