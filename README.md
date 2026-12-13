# Minecraft Paper 1.21.11 + AuthMe

## Windows: запуск без Docker

В папке `server/` есть запускатель и скрипты настройки. Установите 64-битную Java 21 или новее, прочитайте лицензию Minecraft и, если согласны с ней, измените в `server/eula.txt` `eula=false` на `eula=true`. Затем запустите `server/start.bat`. При первом запуске будут скачаны Paper и AuthMe.

Whitelist включён. В консоли сервера добавьте свой ник командой `whitelist add ВашНик`, затем подключитесь к `localhost:25565`. При первом входе зарегистрируйтесь через `/register <пароль> <пароль>`, при следующих входах используйте `/login <пароль>`. Подробнее — в [`server/README.md`](server/README.md).

## Альтернатива: Docker

Если Docker уже установлен, можно запустить сервер через `docker-compose.yml` в корне:

```bash
docker compose up -d
docker compose logs -f minecraft
```

Перед запуском прочитайте настройку whitelist в `docker-compose.yml`. Прямой запуск на Windows и Docker — альтернативные способы; не запускайте оба варианта одновременно на одних и тех же данных мира.
