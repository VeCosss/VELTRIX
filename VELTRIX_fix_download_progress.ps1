$ErrorActionPreference = "Stop"

# Run this script from the VELTRIX repository root.
$file = Join-Path (Get-Location) "src\App.tsx"

if (-not (Test-Path $file)) {
    throw "Не найден src\App.tsx. Открой PowerShell в корне репозитория VELTRIX."
}

$content = Get-Content -LiteralPath $file -Raw
$old = 'd.total?`${Math.min(100,d.downloaded/d.total*100)}%`:d.status==="completed"?"100%":"12%"'
$new = 'd.total?`${Math.min(100,d.downloaded/d.total*100)}%`:d.status==="completed"?"100%":"0%"'

if (-not $content.Contains($old)) {
    throw "Исходная строка не найдена. Файл отличается от версии, для которой подготовлен патч. Ничего не изменено."
}

$backup = "$file.bak"
Copy-Item -LiteralPath $file -Destination $backup -Force
$content = $content.Replace($old, $new)
Set-Content -LiteralPath $file -Value $content -NoNewline -Encoding utf8

Write-Host "Готово: src\App.tsx обновлён." -ForegroundColor Green
Write-Host "Резервная копия: src\App.tsx.bak"
Write-Host ""
Write-Host "Проверь изменения:"
Write-Host "  git diff -- src/App.tsx"
Write-Host ""
Write-Host "Затем отправь их в свою ветку:"
Write-Host "  git add src/App.tsx"
Write-Host '  git commit -m "Fix unknown-size download progress display"'
Write-Host "  git push origin fix/webview-parent-window"
