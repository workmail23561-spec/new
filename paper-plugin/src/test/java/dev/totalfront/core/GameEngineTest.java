package dev.totalfront.core;

import org.junit.jupiter.api.Test;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

class GameEngineTest {
    @Test
    void newCampaignHasCompleteMap() {
        GameState state = GameState.createNew(42);
        assertEquals(16, state.getProvinces().size());
        assertEquals(4, state.getCountries().size());
        assertEquals(4, state.getArmies().size());
        for (GameState.Country country : state.getCountries()) {
            assertNotNull(state.province(country.capital), "Missing capital for " + country.id);
        }
        assertEquals(4, state.neighbors(state.province("p05")).size());
        assertEquals(2, state.neighbors(state.province("p00")).size());
    }

    @Test
    void claimingAndBuildingValidateOwnershipAndCost() {
        GameState state = GameState.createNew(42);
        GameEngine engine = new GameEngine(state);
        assertTrue(engine.claimCountry("north", "player-1").success());
        GameState.Country north = state.country("north");
        int before = north.industryPoints;
        assertTrue(engine.buildIndustry(north, "p00").success());
        assertEquals(before - 60, north.industryPoints);
        assertEquals(2, state.province("p00").industry);
        assertFalse(engine.buildIndustry(state.country("east"), "p00").success());
        assertTrue(engine.claimCountry("east", "player-2").success());
        assertFalse(engine.claimCountry("south", "player-2").success());
    }

    @Test
    void recruitingAndResearchSpendResources() {
        GameState state = GameState.createNew(42);
        GameEngine engine = new GameEngine(state);
        GameState.Country north = state.country("north");
        int armies = state.getArmies().size();
        assertTrue(engine.recruit(north, "p00").success());
        assertEquals(armies + 1, state.getArmies().size());
        north.researchPoints = 200;
        assertTrue(engine.research(north, "logistics").success());
        assertTrue(north.hasTech("logistics"));
        assertEquals(100, north.researchPoints);
        assertFalse(engine.research(north, "logistics").success());
    }

    @Test
    void diplomacyAndMovementRespectWar() {
        GameState state = GameState.createNew(42);
        GameEngine engine = new GameEngine(state);
        GameState.Country north = state.country("north");
        GameState.Army army = state.getArmies().get(0);
        army.province = "p01";
        assertFalse(engine.orderMove(north, army.id, "p02").success());
        assertTrue(engine.diplomacy(north, "east", "declare").success());
        assertTrue(north.isAtWarWith("east"));
        assertTrue(engine.orderMove(north, army.id, "p02").success());
        assertEquals("p02", army.target);
        north.politicalPower = 100;
        assertTrue(engine.diplomacy(north, "east", "peace").success());
        assertFalse(north.isAtWarWith("east"));
    }

    @Test
    void dailyTickProducesAndResolvesCapture() {
        GameState state = GameState.createNew(42);
        GameEngine engine = new GameEngine(state);
        for (GameState.Country country : state.getCountries()) country.ai = false;
        GameState.Country north = state.country("north");
        GameState.Army army = state.getArmies().get(0);
        army.province = "p01";
        army.strength = 100;
        army.target = "p02";
        north.wars.add("east");
        state.country("east").wars.add("north");
        state.armies.removeIf(a -> !north.id.equals(a.owner));
        int oldIndustry = north.industryPoints;
        engine.advanceDay();
        assertEquals(1, state.getDay());
        assertTrue(north.industryPoints > oldIndustry);
        assertEquals("north", state.province("p02").owner);
        assertEquals("p02", army.province);
    }

    @Test
    void unitRecruitmentSupportsTanksAndPlanes() {
        GameState state = GameState.createNew(42);
        GameEngine engine = new GameEngine(state);
        GameState.Country north = state.country("north");
        north.industryPoints = 500;
        north.manpower = 200;
        north.supplies = 200;
        north.fuel = 200;

        assertTrue(engine.recruit(north, "p00", "tank").success());
        assertTrue(engine.recruit(north, "p00", "plane").success());
        assertEquals("tank", state.getArmies().get(4).getKind());
        assertEquals("plane", state.getArmies().get(5).getKind());
        assertEquals(70, state.getArmies().get(4).getStrength());
        assertEquals(55, state.getArmies().get(5).getStrength());
        assertFalse(engine.recruit(north, "p00", "spaceship").success());
    }

    @Test
    void codecAndStorageRoundTrip() throws Exception {
        GameState state = GameState.createNew(42);
        GameEngine engine = new GameEngine(state);
        engine.claimCountry("north", "player-1");
        engine.buildIndustry(state.country("north"), "p00");
        state.log.add("round trip");

        GameState loaded = GameStorage.load(writeTemporarySave(state));
        assertNotNull(loaded);
        assertEquals(state.getDay(), loaded.getDay());
        assertEquals(state.getSeed(), loaded.getSeed());
        assertEquals(16, loaded.getProvinces().size());
        assertEquals(4, loaded.getArmies().size());
        assertEquals("north", loaded.countryForController("player-1").id);
        assertEquals("player-1", loaded.countryForController("player-1").controller);
        assertEquals(2, loaded.province("p00").industry);
        assertEquals(state.getLog(), loaded.getLog(), "expected=" + state.getLog() + " actual=" + loaded.getLog());
    }

    private Path writeTemporarySave(GameState state) throws Exception {
        Path directory = Files.createTempDirectory("frontline-test");
        GameStorage.save(directory, state);
        return directory;
    }
}
