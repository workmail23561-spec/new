# Infinite Matrix — автоматическая сборка лабораторной

Репозиторий-склад для лабораторной работы «Unreal Engine. Создание простой игры»
(Infinite Matrix, по PDF «Задание GameDev»).

## Что здесь будет

1. `InfiniteMatrixStarterProject.zip` — заготовка проекта (сюда её загружает пользователь).
2. `AutoBuild.py` — скрипт-автосборщик, который по инструкции из PDF создаёт:
   - `BP_Player`: ForwardSpeed = 2000, движение по X через AddActorWorldOffset (Sweep),
     IsDead + Branch, RestartWidget (Create Widget → WBP_Restart), функции DisplayRestart и RestartGame;
   - `BP_Tunnel`: TriggerZone (Box Extent 32,500,500 @ 2532,0,0), SpawnPoint (Scene @ 2500,0,0),
     WallMesh (SM_Hole_0X @ 2470,0,0), RotateSpeed = 30, RandomizeWall, ссылка на TunnelSpawner,
     OnComponentBeginOverlap / OnComponentHit;
   - `BP_TunnelSpawner`: SpawnTunnel, SpawnTunnelAtSpawnPoint, SpawnInitialTunnels (3 туннеля),
     NewestTunnel;
   - `WBP_Restart`: On Clicked → RestartGame + SpawnInitialTunnels.
3. `ОТЧЁТ.md` — пошаговый чек-лист с точными значениями (для отчёта).

## Как загрузить заготовку

GitHub → этот репозиторий → **Add file → Upload files** → перетащить
`InfiniteMatrixStarterProject.zip` → **Commit changes**.
