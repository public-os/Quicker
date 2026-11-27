# Quicker – startup script (Windows PowerShell)
# Run from project root: .\start.ps1

Write-Host "=== Starting Quicker ===" -ForegroundColor Cyan

$PY = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not $PY) {
  $PY = "python"
}

# Start backend
Start-Process powershell -ArgumentList "-NoExit", "-Command", `
  "cd '$PSScriptRoot\backend'; & '$PY' -m uvicorn main:app --reload --port 8000"

Start-Sleep -Seconds 2

# Start frontend
Start-Process powershell -ArgumentList "-NoExit", "-Command", `
  "cd '$PSScriptRoot\frontend'; npm run dev"

Write-Host "Backend : http://localhost:8000" -ForegroundColor Green
Write-Host "Frontend: http://localhost:5173" -ForegroundColor Green
Write-Host "API docs: http://localhost:8000/docs" -ForegroundColor Yellow
