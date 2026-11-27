$ErrorActionPreference='Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
New-Item -ItemType Directory -Force -Path output/evidence | Out-Null
function Verify($artifact,$command) {
  & $command | Tee-Object -FilePath "output/evidence/$artifact.txt" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "$artifact failed." }
}
Verify typecheck { npm.cmd run typecheck }
Verify python-checks { & .runtime/venv/Scripts/python.exe -m pytest -q python }
Verify api-checks { npm.cmd run test:api }
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.runtime/playwright'
$env:ORION_CAPTURE = 'true'
Verify browser-checks { node --env-file=.env node_modules/@playwright/test/cli.js test }
$env:NEXT_TELEMETRY_DISABLED = '1'
Verify build-checks { npm.cmd run build }
