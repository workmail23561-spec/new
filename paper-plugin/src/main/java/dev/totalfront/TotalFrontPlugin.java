package dev.totalfront;

import dev.totalfront.core.GameEngine;
import dev.totalfront.core.GameState;
import dev.totalfront.core.GameStorage;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.command.PluginCommand;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;

/** Paper entry point for the Total Front strategy prototype. */
public final class TotalFrontPlugin extends JavaPlugin implements CommandExecutor {
    private GameEngine engine;
    private ItemShop itemShop;
    private VehicleFactory vehicleFactory;
    private Path dataDirectory;
    private BukkitTask dayTask;

    @Override
    public void onEnable() {
        dataDirectory = getDataFolder().toPath();
        try {
            Files.createDirectories(dataDirectory);
            GameState loaded = GameStorage.load(dataDirectory);
            engine = new GameEngine(loaded == null ? GameState.createNew(System.nanoTime()) : loaded);
            if (loaded == null) save();
        } catch (IOException | RuntimeException exception) {
            getLogger().severe("Could not load the Total Front campaign: " + exception.getMessage());
            getServer().getPluginManager().disablePlugin(this);
            return;
        }

        itemShop = new ItemShop(this);
        vehicleFactory = new VehicleFactory(this);
        getServer().getPluginManager().registerEvents(itemShop, this);
        PluginCommand command = getCommand("totalfront");
        if (command == null) throw new IllegalStateException("totalfront command is missing from plugin.yml");
        command.setExecutor(this);
        dayTask = getServer().getScheduler().runTaskTimer(this, this::advanceDayAutomatically,
                GameEngine.TICKS_PER_DAY, GameEngine.TICKS_PER_DAY);
        getLogger().info("Total Front campaign loaded: day " + engine.getState().getDay());
    }

    @Override
    public void onDisable() {
        if (dayTask != null) {
            dayTask.cancel();
            dayTask = null;
        }
        save();
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (engine == null) {
            sender.sendMessage("§cThe Total Front campaign is not loaded.");
            return true;
        }
        if (args.length == 0) {
            status(sender);
            return true;
        }

        String subcommand = args[0].toLowerCase(Locale.ROOT);
        switch (subcommand) {
            case "status" -> status(sender);
            case "map" -> map(sender);
            case "armies" -> armies(sender);
            case "log" -> log(sender);
            case "help" -> help(sender);
            case "join" -> join(sender, args);
            case "build" -> build(sender, args);
            case "fortify" -> fortify(sender, args);
            case "recruit" -> recruit(sender, args);
            case "units" -> units(sender);
            case "research" -> research(sender, args);
            case "move" -> move(sender, args);
            case "vehicle" -> vehicle(sender, args);
            case "diplomacy" -> diplomacy(sender, args);
            case "next" -> nextDay(sender);
            case "reset" -> resetCampaign(sender);
            case "shop" -> itemShop.sendShop(sender);
            case "buy" -> buy(sender, args);
            case "coins" -> coins(sender);
            default -> help(sender);
        }
        return true;
    }

    private void status(CommandSender sender) {
        GameState state = engine.getState();
        sender.sendMessage("§6=== Total Front | Day " + state.getDay() + " ===");
        GameState.Country country = countryFor(sender);
        if (country == null) {
            sender.sendMessage("§eNo faction claimed. Use /tf join <country>.");
            for (GameState.Country candidate : state.getCountries()) {
                String controller = "unassigned".equals(candidate.getController())
                        ? "available" : candidate.getController();
                sender.sendMessage("§f" + candidate.getId() + " §7— " + candidate.getName()
                        + " §7(| " + controller + " | provinces: " + countProvinces(candidate.getId()) + ")");
            }
            return;
        }
        sender.sendMessage("§e" + country.getName() + " §7(" + country.getId() + ")");
        sender.sendMessage("§7Industry: §f" + country.getIndustryPoints()
                + " §7| Fuel: §f" + country.getFuel()
                + " §7| Ammo: §f" + country.getAmmo()
                + " §7| Supplies: §f" + country.getSupplies());
        sender.sendMessage("§7Research: §f" + country.getResearchPoints()
                + " §7| Manpower: §f" + country.getManpower()
                + " §7| Political: §f" + country.getPoliticalPower());
        sender.sendMessage("§7Provinces: §f" + countProvinces(country.getId())
                + " §7| Armies: §f" + countArmies(country.getId()));
        sender.sendMessage("§7Technologies: §f" + (country.getTechs().isEmpty()
                ? "none" : String.join(", ", country.getTechs())));
        sender.sendMessage("§7Wars: §f" + (country.getWars().isEmpty()
                ? "none" : String.join(", ", country.getWars())));
        sender.sendMessage("§7Use /tf map, /tf armies, /tf shop and /tf help.");
    }

    private void map(CommandSender sender) {
        for (GameState.Province province : engine.getState().getProvinces()) {
            sender.sendMessage("§f" + province.getId() + " §7" + province.getName()
                    + " §8[" + province.getX() + "," + province.getY() + "§8] §7| Owner: §f"
                    + ownerName(province.getOwner()) + " §7| Terrain: §f" + province.getTerrain()
                    + " §7| Industry: §f" + province.getIndustry()
                    + " §7| Fort: §f" + province.getFortification());
        }
    }

    private void armies(CommandSender sender) {
        GameState.Country country = countryFor(sender);
        for (GameState.Army army : engine.getState().getArmies()) {
            if (country != null && !country.getId().equals(army.getOwner())) continue;
            GameState.Province province = engine.getState().province(army.getProvince());
            sender.sendMessage("§f" + army.getId() + " §7| " + army.getName()
                    + " §7| Owner: §f" + army.getOwner()
                    + " §7| At: §f" + (province == null ? army.getProvince() : province.getName())
                    + " §7| Strength: §f" + army.getStrength()
                    + " §7| Supply: §f" + army.getSupply()
                    + (army.getTarget() == null ? "" : " §7| Order -> §f" + army.getTarget()));
        }
    }

    private void log(CommandSender sender) {
        List<String> entries = engine.getState().getLog();
        int from = Math.max(0, entries.size() - 12);
        for (int i = from; i < entries.size(); i++) {
            sender.sendMessage("§7" + entries.get(i));
        }
    }

    private void help(CommandSender sender) {
        String[] lines = {
                "§6=== Total Front commands ===",
                "§f/tf status §7| map | armies | log | help",
                "§f/tf join <country> §7— claim an unassigned faction",
                "§f/tf build <province> §7— industry plant, 60 industry",
                "§f/tf fortify <province> §7— fortification, 30 industry",
                "§f/tf recruit <province> [infantry|tank|plane] §7— recruit a unit",
                "§f/tf units §7— list unit types and costs",
                "§f/tf research [technology] §7— logistics, armor, industry, diplomacy",
                "§f/tf move <army> <province> §7— move or attack on the next day",
                "§f/tf vehicle <tank|plane|clear> §7— decorative world models",
                "§f/tf diplomacy <country> <improve|declare|peace>",
                "§f/tf shop §7| buy <item> | coins §7— economy and items",
                "§f/tf next §7| reset §7— admin campaign controls"
        };
        for (String line : lines) sender.sendMessage(line);
    }

    private void join(CommandSender sender, String[] args) {
        if (!(sender instanceof Player player)) {
            sender.sendMessage("§cOnly a player can claim a faction.");
            return;
        }
        if (args.length < 2) {
            joinList(sender);
            return;
        }
        respond(engine.claimCountry(args[1], player.getUniqueId().toString()), sender);
    }

    private void joinList(CommandSender sender) {
        for (GameState.Country country : engine.getState().getCountries()) {
            String controller = "unassigned".equals(country.getController())
                    ? "available" : country.getController();
            sender.sendMessage("§f" + country.getId() + " §7— " + country.getName()
                    + " §7(| " + controller + ")");
        }
        sender.sendMessage("§7Use /tf join <country>.");
    }

    private void build(CommandSender sender, String[] args) {
        if (args.length < 2) {
            sender.sendMessage("§cUsage: /tf build <province>");
            return;
        }
        GameState.Country country = requiredCountry(sender);
        if (country != null) respond(engine.buildIndustry(country, args[1]), sender);
    }

    private void fortify(CommandSender sender, String[] args) {
        if (args.length < 2) {
            sender.sendMessage("§cUsage: /tf fortify <province>");
            return;
        }
        GameState.Country country = requiredCountry(sender);
        if (country != null) respond(engine.fortify(country, args[1]), sender);
    }

    private void recruit(CommandSender sender, String[] args) {
        if (args.length < 2) {
            sender.sendMessage("§cUsage: /tf recruit <province> [infantry|tank|plane]");
            return;
        }
        GameState.Country country = requiredCountry(sender);
        if (country != null) {
            String kind = args.length >= 3 ? args[2] : "infantry";
            respond(engine.recruit(country, args[1], kind), sender);
        }
    }

    private void units(CommandSender sender) {
        for (GameEngine.Unit unit : GameEngine.units().values()) {
            sender.sendMessage("§f" + unit.id() + " §7— " + unit.name() + " §7(| " + unit.industryCost()
                    + " industry, " + unit.manpowerCost() + " manpower, " + unit.suppliesCost()
                    + " supplies, " + unit.fuelCost() + " fuel | strength " + unit.strength() + ")");
        }
    }

    private void vehicle(CommandSender sender, String[] args) {
        if (!(sender instanceof Player player)) {
            sender.sendMessage("§cOnly a player can place a vehicle model.");
            return;
        }
        if (args.length < 2) {
            sender.sendMessage("§cUsage: /tf vehicle <tank|plane|clear>");
            return;
        }
        if ("clear".equalsIgnoreCase(args[1])) {
            if (!isAdmin(sender)) return;
            int removed = vehicleFactory.removeNearby(player);
            sender.sendMessage("§aRemoved " + removed + " TotalFront vehicle parts nearby.");
            return;
        }
        int parts = vehicleFactory.spawn(player, args[1]);
        if (parts == 0) {
            sender.sendMessage("§cUnknown vehicle. Use tank or plane.");
        } else {
            sender.sendMessage("§aSpawned a " + args[1].toLowerCase(Locale.ROOT) + " model with " + parts + " parts.");
        }
    }

    private void research(CommandSender sender, String[] args) {
        if (args.length < 2) {
            for (GameEngine.Tech tech : GameEngine.techs().values()) {
                sender.sendMessage("§f" + tech.id() + " §7— " + tech.name() + " §7(| " + tech.cost()
                        + " research | " + tech.description() + ")");
            }
            return;
        }
        GameState.Country country = requiredCountry(sender);
        if (country != null) respond(engine.research(country, args[1]), sender);
    }

    private void move(CommandSender sender, String[] args) {
        if (args.length < 3) {
            sender.sendMessage("§cUsage: /tf move <army> <province>");
            return;
        }
        GameState.Country country = requiredCountry(sender);
        if (country != null) respond(engine.orderMove(country, args[1], args[2]), sender);
    }

    private void diplomacy(CommandSender sender, String[] args) {
        if (args.length < 3) {
            sender.sendMessage("§cUsage: /tf diplomacy <country> <improve|declare|peace>");
            return;
        }
        GameState.Country country = requiredCountry(sender);
        if (country != null) respond(engine.diplomacy(country, args[1], args[2]), sender);
    }

    private void nextDay(CommandSender sender) {
        if (!isAdmin(sender)) return;
        engine.advanceDay();
        save();
        sender.sendMessage("§aAdvanced to day " + engine.getState().getDay() + ".");
        announceRecentEvents();
    }

    private void resetCampaign(CommandSender sender) {
        if (!isAdmin(sender)) return;
        engine = new GameEngine(GameState.createNew(System.nanoTime()));
        save();
        sender.sendMessage("§aA new Total Front campaign has been created.");
    }

    private void buy(CommandSender sender, String[] args) {
        if (!(sender instanceof Player player)) {
            sender.sendMessage("§cOnly a player can buy items.");
            return;
        }
        if (args.length < 2) {
            sender.sendMessage("§cUsage: /tf buy <item> — see /tf shop");
            return;
        }
        ShopResult result = itemShop.buy(player, args[1]);
        sender.sendMessage((result.success() ? "§a" : "§c") + result.message());
    }

    private void coins(CommandSender sender) {
        if (!(sender instanceof Player player)) {
            sender.sendMessage("§cOnly a player has a coin balance.");
            return;
        }
        sender.sendMessage("§eYour balance: §f" + itemShop.coins(player) + " coins§e.");
    }

    private void advanceDayAutomatically() {
        if (engine == null) return;
        engine.advanceDay();
        save();
        announceRecentEvents();
    }

    private void announceRecentEvents() {
        List<String> entries = engine.getState().getLog();
        int from = Math.max(0, entries.size() - 3);
        for (Player player : getServer().getOnlinePlayers()) {
            for (int i = from; i < entries.size(); i++) {
                player.sendMessage("§7" + entries.get(i));
            }
        }
    }

    private GameState.Country countryFor(CommandSender sender) {
        if (!(sender instanceof Player player) || engine == null) return null;
        return engine.getState().countryForController(player.getUniqueId().toString());
    }

    private GameState.Country requiredCountry(CommandSender sender) {
        GameState.Country country = countryFor(sender);
        if (country == null) sender.sendMessage("§cJoin a faction first with /tf join <country>.");
        return country;
    }

    private boolean isAdmin(CommandSender sender) {
        if (sender.hasPermission("totalfront.admin")) return true;
        sender.sendMessage("§cYou need the totalfront.admin permission.");
        return false;
    }

    private void respond(GameEngine.ActionResult result, CommandSender sender) {
        if (result.success()) {
            save();
            sender.sendMessage("§a" + result.message());
        } else {
            sender.sendMessage("§c" + result.message());
        }
    }

    private String ownerName(String ownerId) {
        GameState.Country owner = engine.getState().country(ownerId);
        return owner == null ? ownerId : owner.getName();
    }

    private int countProvinces(String countryId) {
        int count = 0;
        for (GameState.Province province : engine.getState().getProvinces()) {
            if (countryId.equals(province.getOwner())) count++;
        }
        return count;
    }

    private int countArmies(String countryId) {
        int count = 0;
        for (GameState.Army army : engine.getState().getArmies()) {
            if (countryId.equals(army.getOwner())) count++;
        }
        return count;
    }

    private void save() {
        if (engine == null || dataDirectory == null) return;
        try {
            GameStorage.save(dataDirectory, engine.getState());
        } catch (IOException exception) {
            getLogger().severe("Could not save the Total Front campaign: " + exception.getMessage());
        }
    }
}
