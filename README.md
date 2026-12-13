# Minecraft Paper 1.21.11 + AuthMe

## Установка одним PowerShell-скриптом

Скачайте [`setup-server.ps1`](setup-server.ps1) в пустую папку сервера, откройте PowerShell в этой папке и выполните:

```powershell
Set-ExecutionPolicy -Scope Process Bypass -Force
.\setup-server.ps1
```

Нужна 64-битная Java 21 или новее. Скрипт скачает стабильный Paper 1.21.11 и AuthMe, создаст настройки и whitelist, спросит согласие с EULA, а затем запустит сервер. При согласии с EULA введите `YES`. Для последующих запусков создан `start.bat`.

## Windows: запуск без Docker вручную

В папке `server/` также есть отдельный запускатель и скрипты настройки. Установите 64-битную Java 21 или новее, прочитайте лицензию Minecraft и, если согласны с ней, измените в `server/eula.txt` `eula=false` на `eula=true`. Затем запустите `server/start.bat`. При первом запуске будут скачаны Paper и AuthMe.

Whitelist включён. В консоли сервера добавьте свой ник командой `whitelist add ВашНик`, затем подключитесь к `localhost:25565`. При первом входе зарегистрируйтесь через `/register <пароль> <пароль>`, при следующих входах используйте `/login <пароль>`. Подробнее — в [`server/README.md`](server/README.md).

## Альтернатива: Docker

Если Docker уже установлен, можно запустить сервер через `docker-compose.yml` в корне:

```bash
docker compose up -d
docker compose logs -f minecraft
```

Перед запуском прочитайте настройку whitelist в `docker-compose.yml`. Прямой запуск на Windows и Docker — альтернативные способы; не запускайте оба варианта одновременно на одних и тех же данных мира.
