@echo off
cd /d "%~dp0"

REM ── Ollama (локальная Gemma) ──
where ollama >nul 2>nul
if %errorlevel%==0 (
    echo [run_server] Проверяю, запущена ли Ollama...
    curl -s -o nul -w "%%{http_code}" http://127.0.0.1:11434/api/version | findstr "200" >nul
    if errorlevel 1 (
        echo [run_server] Запускаю "ollama serve" в отдельном окне...
        start "Ollama" cmd /k ollama serve
        timeout /t 3 /nobreak >nul
    ) else (
        echo [run_server] Ollama уже запущена.
    )
) else (
    echo [run_server] Команда "ollama" не найдена в PATH — пропускаю автозапуск Ollama.
    echo [run_server] Установи Ollama: https://ollama.com/download
)

REM ── Silero TTS сервер ──
if not exist venv (
    echo [run_server] Создаю виртуальное окружение для TTS-сервера...
    python -m venv venv
    call venv\Scripts\activate.bat
    pip install --upgrade pip
    pip install -r requirements.txt
    pip install python-multipart scipy
    echo [run_server] Скачиваю локальную модель распознавания речи Whisper ^(small, ru^)...
    python -c "from faster_whisper import WhisperModel; WhisperModel('small', device='cpu', compute_type='int8'); print('[run_server] Whisper готов.')"
) else (
    call venv\Scripts\activate.bat
    pip install python-multipart scipy
)
python tts_server.py
pause
