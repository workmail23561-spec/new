# Windows server: Paper 1.21.11 + AuthMe

This folder runs directly on Windows; Docker is not required. The first start downloads the latest stable Paper build for Minecraft 1.21.11 and AuthMe Reloaded 6.0.1 from their project release endpoints.

## Before starting

1. Install **Java 21 or newer** (64-bit). Open a new PowerShell window and check with `java -version`.
2. Read the Minecraft EULA: <https://www.minecraft.net/eula>. If you agree, edit `eula.txt` and change `eula=false` to `eula=true`.
3. Double-click `start.bat`. Keep the window open. The first launch downloads Paper and AuthMe; Paper may restart once to create its config files.

The server uses `online-mode=false` and AuthMe for password-based logins. It also has the whitelist enabled for safety. In the server console window, add your in-game name:

```text
whitelist add YourMinecraftName
```

Then connect from the same computer to `localhost:25565`. On first join register with `/register <password> <password>`; next time use `/login <password>`. Do not reuse your Microsoft/Minecraft account password.

To stop safely, type `stop` in the server console. Server files and worlds stay in this folder. Back up the world folders regularly.

## Letting friends connect

Allow inbound TCP port `25565` in Windows Firewall and forward that port on your router to this PC. Share your public IP only with people you trust. Add each allowed name from the server console with `whitelist add PlayerName`.

Keep AuthMe installed and confirm it loads in the console before allowing anyone in: offline-mode does not verify Microsoft accounts. If you only want licensed accounts, set `online-mode=true` in `server.properties` and remove AuthMe from `plugins` instead of using password registration.
