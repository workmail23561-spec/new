package dev.hoi4mc;

import com.mojang.brigadier.Command;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.context.CommandContext;
import com.mojang.logging.LogUtils;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.storage.LevelResource;
import net.minecraftforge.common.MinecraftForge;
import net.minecraftforge.event.RegisterCommandsEvent;
import net.minecraftforge.event.TickEvent;
import net.minecraftforge.event.entity.player.PlayerEvent;
import net.minecraftforge.event.server.ServerStartedEvent;
import net.minecraftforge.event.server.ServerStoppedEvent;
import net.minecraftforge.eventbus.api.SubscribeEvent;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext;
import org.slf4j.Logger;

import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;

@Mod(HoI4Mod.MOD_ID)
public final class HoI4Mod {
    public static final String MOD_ID = "hoi4mc";
    private static final Logger LOGGER = LogUtils.getLogger();

    private MinecraftServer server;
    private Path worldDirectory;
    private GameEngine engine;
    private int ticksUntilDay;
    private boolean storageFailed;

    public HoI4Mod(FMLJavaModLoadingContext context) {
        MinecraftForge.EVENT_BUS.register(this);
    }

    @SubscribeEvent
    public void onServerStarted(ServerStartedEvent event) {
        server = event.getServer();
        worldDirectory = server.getWorldPath(LevelResource.ROOT);
        ticksUntilDay = 0;
        storageFailed = false;
        try {
            GameState loaded = GameStorage.load(worldDirectory);
            engine = new GameEngine(loaded == null ? GameState.createNew(System.nanoTime()) : loaded);
            if (loaded == null) save();
            LOGGER.info("Frontline campaign loaded: day {}", engine.getState().getDay());
        } catch (IOException | RuntimeException exception) {
            storageFailed = true;
            engine = new GameEngine(GameState.createNew(System.nanoTime()));
            LOGGER.error("Could not load the Frontline save; playing with a new in-memory campaign", exception);
        }
    }

    @SubscribeEvent
    public void onServerStopped(ServerStoppedEvent event) {
        save();
        engine = null;
        server = null;
        worldDirectory = null;
    }

    @SubscribeEvent
    public void onServerTick(TickEvent.ServerTickEvent.Post event) {
        if (engine == null || event.getServer() != server || storageFailed) return;
        ticksUntilDay++;
        if (ticksUntilDay >= GameEngine.TICKS_PER_DAY) {
            ticksUntilDay = 0;
            advanceDay(null);
        }
    }

    @SubscribeEvent
    public void onPlayerLogin(PlayerEvent.PlayerLoggedInEvent event) {
        if (!(event.getEntity() instanceof ServerPlayer player) || engine == null) return;
        String controller = player.getUUID().toString();
        GameState state = engine.getState();
        if (state.countryForController(controller) == null) {
            GameState.Country selected = null;
            for (GameState.Country country : state.getCountries()) {
                if ("unassigned".equals(country.controller)) {
                    selected = country;
                    break;
                }
            }
            if (selected == null) {
                player.sendSystemMessage(Component.literal("All Frontline countries are already claimed. You can spectate with /hoi4 status."));
            } else {
                GameEngine.ActionResult result = engine.claimCountry(selected.id, controller);
                player.sendSystemMessage(Component.literal(result.message()));
                save();
            }
        }
        status(player.createCommandSourceStack());
    }

    @SubscribeEvent
    public void onRegisterCommands(RegisterCommandsEvent event) {
        event.getDispatcher().register(Commands.literal("hoi4")
                .executes(context -> status(context.getSource()))
                .then(Commands.literal("status").executes(context -> status(context.getSource())))
                .then(Commands.literal("map").executes(context -> map(context.getSource())))
                .then(Commands.literal("armies").executes(context -> armies(context.getSource())))
                .then(Commands.literal("log").executes(context -> log(context.getSource())))
                .then(Commands.literal("help").executes(context -> help(context.getSource())))
                .then(Commands.literal("join")
                        .executes(context -> joinList(context.getSource()))
                        .then(Commands.argument("country", StringArgumentType.word())
                                .executes(context -> join(context.getSource(), StringArgumentType.getString(context, "country")))))
                .then(Commands.literal("build")
                        .then(Commands.argument("province", StringArgumentType.word())
                                .executes(context -> build(context.getSource(), StringArgumentType.getString(context, "province")))))
                .then(Commands.literal("fortify")
                        .then(Commands.argument("province", StringArgumentType.word())
                                .executes(context -> fortify(context.getSource(), StringArgumentType.getString(context, "province")))))
                .then(Commands.literal("recruit")
                        .then(Commands.argument("province", StringArgumentType.word())
                                .executes(context -> recruit(context.getSource(), StringArgumentType.getString(context, "province")))))
                .then(Commands.literal("research")
                        .executes(context -> researchList(context.getSource()))
                        .then(Commands.argument("tech", StringArgumentType.word())
                                .executes(context -> research(context.getSource(), StringArgumentType.getString(context, "tech")))))
                .then(Commands.literal("move")
                        .then(Commands.argument("army", StringArgumentType.word())
                                .then(Commands.argument("province", StringArgumentType.word())
                                        .executes(context -> move(context.getSource(),
                                                StringArgumentType.getString(context, "army"),
                                                StringArgumentType.getString(context, "province"))))))
                .then(Commands.literal("diplomacy")
                        .then(Commands.argument("country", StringArgumentType.word())
                                .then(Commands.argument("action", StringArgumentType.word())
                                        .executes(context -> diplomacy(context.getSource(),
                                                StringArgumentType.getString(context, "country"),
                                                StringArgumentType.getString(context, "action"))))))
                .then(Commands.literal("next")
                        .requires(source -> source.hasPermission(2))
                        .executes(context -> nextDay(context.getSource())))
                .then(Commands.literal("reset")
                        .requires(source -> source.hasPermission(2))
                        .executes(context -> reset(context.getSource()))));
    }

    private int status(CommandContext<CommandSourceStack> context) {
        return status(context.getSource());
    }

    private int status(CommandSourceStack source) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        GameState state = engine.getState();
        GameState.Country country = countryFor(source);
        source.sendSuccess(() -> Component.literal("=== HOI4: Frontline | Day " + state.getDay() + " ==="), false);
        if (country == null) {
            source.sendSuccess(() -> Component.literal("No country claimed. Use /hoi4 join <country> or wait for automatic assignment on login."), false);
            for (GameState.Country candidate : state.getCountries()) {
                source.sendSuccess(() -> Component.literal(candidate.id + " | " + candidate.name + " | "
                        + (candidate.ai ? "AI" : candidate.controller) + " | provinces: " + countProvinces(candidate.id)), false);
            }
            return Command.SINGLE_SUCCESS;
        }
        source.sendSuccess(() -> Component.literal(country.name + " (" + country.id + ") | industry "
                + country.industryPoints + " | fuel " + country.fuel + " | ammo " + country.ammo
                + " | supplies " + country.supplies), false);
        source.sendSuccess(() -> Component.literal("Research " + country.researchPoints + " | manpower "
                + country.manpower + " | political " + country.politicalPower + " | provinces "
                + countProvinces(country.id) + " | armies " + countArmies(country.id)), false);
        source.sendSuccess(() -> Component.literal("Techs: " + (country.techs.isEmpty() ? "none" : String.join(", ", country.techs))
                + " | wars: " + (country.wars.isEmpty() ? "none" : String.join(", ", country.wars))), false);
        source.sendSuccess(() -> Component.literal("Use /hoi4 map, /hoi4 armies, /hoi4 research and /hoi4 help."), false);
        return Command.SINGLE_SUCCESS;
    }

    private int map(CommandSourceStack source) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        for (GameState.Province province : engine.getState().getProvinces()) {
            GameState.Country owner = engine.getState().country(province.owner);
            String ownerName = owner == null ? province.owner : owner.name;
            source.sendSuccess(() -> Component.literal(province.id + " " + province.name + " [" + province.x + "," + province.y + "] | "
                    + ownerName + " | terrain " + province.terrain + " | industry " + province.industry
                    + " | fuel " + province.fuel + " | fort " + province.fortification), false);
        }
        return Command.SINGLE_SUCCESS;
    }

    private int armies(CommandSourceStack source) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        GameState.Country country = countryFor(source);
        for (GameState.Army army : engine.getState().getArmies()) {
            if (country != null && !country.id.equals(army.owner)) continue;
            GameState.Province province = engine.getState().province(army.province);
            source.sendSuccess(() -> Component.literal(army.id + " | " + army.name + " | owner "
                    + army.owner + " | at " + (province == null ? army.province : province.name)
                    + " | strength " + army.strength + " | supply " + army.supply
                    + (army.target == null ? "" : " | order -> " + army.target)), false);
        }
        return Command.SINGLE_SUCCESS;
    }

    private int log(CommandSourceStack source) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        List<String> entries = engine.getState().getLog();
        int from = Math.max(0, entries.size() - 12);
        for (int i = from; i < entries.size(); i++) {
            String entry = entries.get(i);
            source.sendSuccess(() -> Component.literal(entry), false);
        }
        return Command.SINGLE_SUCCESS;
    }

    private int help(CommandSourceStack source) {
        String[] lines = {
                "/hoi4 status | map | armies | log | help",
                "/hoi4 join <country> — claim an unassigned country",
                "/hoi4 build <province> — industry plant, 60 industry",
                "/hoi4 fortify <province> — fortification, 30 industry",
                "/hoi4 recruit <province> — new army, 60 industry + 10 manpower + 10 supplies",
                "/hoi4 research [tech] — logistics, armor, industry, diplomacy",
                "/hoi4 move <army> <province> — adjacent move or attack on next day",
                "/hoi4 diplomacy <country> <improve|declare|peace>",
                "/hoi4 next — advance one day (permission level 2)"
        };
        for (String line : lines) source.sendSuccess(() -> Component.literal(line), false);
        return Command.SINGLE_SUCCESS;
    }

    private int joinList(CommandSourceStack source) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        for (GameState.Country country : engine.getState().getCountries()) {
            source.sendSuccess(() -> Component.literal(country.id + " | " + country.name + " | "
                    + ("unassigned".equals(country.controller) ? "available" : country.controller)), false);
        }
        return Command.SINGLE_SUCCESS;
    }

    private int join(CommandSourceStack source, String countryId) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        ServerPlayer player = player(source);
        if (player == null) return failure(source, "Only a player can claim a country.");
        GameEngine.ActionResult result = engine.claimCountry(countryId, player.getUUID().toString());
        return respond(source, result);
    }

    private int build(CommandSourceStack source, String province) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        return respond(source, engine.buildIndustry(countryFor(source), province));
    }

    private int fortify(CommandSourceStack source, String province) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        return respond(source, engine.fortify(countryFor(source), province));
    }

    private int recruit(CommandSourceStack source, String province) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        return respond(source, engine.recruit(countryFor(source), province));
    }

    private int researchList(CommandSourceStack source) {
        for (GameEngine.Tech tech : GameEngine.techs().values()) {
            source.sendSuccess(() -> Component.literal(tech.id() + " | " + tech.name() + " | " + tech.cost()
                    + " research | " + tech.description()), false);
        }
        return Command.SINGLE_SUCCESS;
    }

    private int research(CommandSourceStack source, String tech) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        return respond(source, engine.research(countryFor(source), tech));
    }

    private int move(CommandSourceStack source, String army, String province) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        return respond(source, engine.orderMove(countryFor(source), army, province));
    }

    private int diplomacy(CommandSourceStack source, String country, String action) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        return respond(source, engine.diplomacy(countryFor(source), country, action));
    }

    private int nextDay(CommandSourceStack source) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        advanceDay(source);
        return Command.SINGLE_SUCCESS;
    }

    private int reset(CommandSourceStack source) {
        engine = new GameEngine(GameState.createNew(System.nanoTime()));
        ticksUntilDay = 0;
        storageFailed = false;
        save();
        source.sendSuccess(() -> Component.literal("A new Frontline campaign has been created."), true);
        return Command.SINGLE_SUCCESS;
    }

    private void advanceDay(CommandSourceStack source) {
        if (engine == null || storageFailed) {
            if (source != null) failure(source, "The campaign is not available.");
            return;
        }
        engine.advanceDay();
        save();
        if (source != null) {
            source.sendSuccess(() -> Component.literal("Advanced to day " + engine.getState().getDay() + ". Use /hoi4 log for recent events."), false);
        } else {
            announceRecentEvents();
        }
    }

    private void announceRecentEvents() {
        if (server == null || engine == null) return;
        List<String> entries = engine.getState().getLog();
        int from = Math.max(0, entries.size() - 3);
        for (ServerPlayer player : server.getPlayerList().getPlayers()) {
            for (int i = from; i < entries.size(); i++) {
                String entry = entries.get(i);
                player.sendSystemMessage(Component.literal(entry));
            }
        }
    }

    private GameState.Country countryFor(CommandSourceStack source) {
        ServerPlayer player = player(source);
        return player == null || engine == null ? null : engine.getState().countryForController(player.getUUID().toString());
    }

    private static ServerPlayer player(CommandSourceStack source) {
        return source.getEntity() instanceof ServerPlayer player ? player : null;
    }

    private int respond(CommandSourceStack source, GameEngine.ActionResult result) {
        if (engine == null) return failure(source, "The campaign is not loaded yet.");
        if (result.success()) save();
        if (result.success()) source.sendSuccess(() -> Component.literal(result.message()), false);
        else source.sendFailure(Component.literal(result.message()));
        return result.success() ? Command.SINGLE_SUCCESS : 0;
    }

    private static int failure(CommandSourceStack source, String message) {
        source.sendFailure(Component.literal(message));
        return 0;
    }

    private int countProvinces(String countryId) {
        int count = 0;
        for (GameState.Province province : engine.getState().getProvinces()) if (countryId.equals(province.owner)) count++;
        return count;
    }

    private int countArmies(String countryId) {
        int count = 0;
        for (GameState.Army army : engine.getState().getArmies()) if (countryId.equals(army.owner)) count++;
        return count;
    }

    private void save() {
        if (engine == null || worldDirectory == null || storageFailed) return;
        try {
            GameStorage.save(worldDirectory, engine.getState());
        } catch (IOException exception) {
            storageFailed = true;
            LOGGER.error("Could not save the Frontline campaign", exception);
        }
    }
}
