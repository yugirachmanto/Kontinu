# Kirim byte ke printer di port COM (serial, USB-serial, atau Bluetooth).
$ErrorActionPreference = 'Stop'
$data = [IO.File]::ReadAllBytes($env:KONTINU_FILE)
$port = New-Object System.IO.Ports.SerialPort $env:KONTINU_PORT, ([int]$env:KONTINU_BAUD)
$port.WriteTimeout = 8000
$port.Handshake = 'None'
$port.DtrEnable = $true
$port.RtsEnable = $true
try {
  $port.Open()
  $port.Write($data, 0, $data.Length)
  # Tunggu buffer kosong sebelum ditutup, supaya ujung struk tidak terpotong.
  while ($port.BytesToWrite -gt 0) { Start-Sleep -Milliseconds 50 }
} finally {
  $port.Dispose()
}
