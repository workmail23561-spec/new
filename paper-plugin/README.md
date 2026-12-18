# TotalFront for Paper

`TotalFront` is a first, server-side prototype inspired by Total War-style strategy games. It is intended for **Paper 1.21.11** and Java 21. It does not require a client-side mod.

## What is in the first version

- Four factions and sixteen abstract provinces on a 4×4 strategic map;
- faction claiming, daily production, industry, fortifications and recruitment;
- technologies, diplomacy, adjacent army movement, battles and basic AI;
- a persistent campaign saved as `plugins/TotalFront/totalfront_state.bin`;
- player coins, a shop and five custom item definitions;
- a usable **Field Ration** item that restores six food points when right-clicked.

The map and armies are strategic abstractions, not physical 3D units. This is a compact gameplay prototype, not a complete Total War clone.

## Install

1. Build the plugin with Java 21:

   ```bash
   ./gradlew -p paper-plugin clean build
   ```

2. Copy `paper-plugin/build/libs/totalfront-paper-0.1.0.jar` into the Paper server's `plugins` folder.
3. Restart the server and check the console for `Total Front campaign loaded`.
4. In game, use `/tf help` (or `/totalfront help`).

## Main commands

```text
/tf status                         faction and resource status
/tf map                            strategic map and province owners
/tf armies                         army list
/tf log                            recent campaign events
/tf join <country>                 claim north, east, south or west
/tf build <province>               build industry for 60 industry
/tf fortify <province>             build fortification for 30 industry
/tf recruit <province>             recruit an army
/tf research [technology]          list or buy technologies
/tf move <army> <province>         order an adjacent move/attack
/tf diplomacy <country> <action>   improve, declare or peace
/tf shop                           list items and prices
/tf buy <item>                     buy an item with player coins
/tf coins                          show your coin balance
/tf next                           advance one day (admin)
/tf reset                          start a new campaign (admin)
```

New players receive 100 coins on their first join. Coins and custom item identities are stored in the player's persistent data. The shop currently sells an iron sword, iron axe, field armor, hunting bow and field ration.

## Build notes

The Paper API is a `compileOnly` dependency and is supplied by the server; it is not shaded into the plugin JAR. The pure strategy and save-codec tests run without a Minecraft server. A real Paper 1.21.11 smoke test is still recommended before using the plugin on a public server.
