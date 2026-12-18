package dev.totalfront.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The complete, Minecraft-independent state of a Frontline game.
 * All mutations are performed by GameEngine or GameStateCodec.
 */
public final class GameState {
    public static final int MAP_WIDTH = 4;
    public static final int MAP_HEIGHT = 4;
    private static final int MAX_LOG_ENTRIES = 100;

    long day;
    long seed;
    long randomState;
    int nextArmyId;
    String winner;
    final List<Province> provinces = new ArrayList<>();
    final List<Country> countries = new ArrayList<>();
    final List<Army> armies = new ArrayList<>();
    final List<String> log = new ArrayList<>();

    public GameState() {
    }

    public static GameState createNew(long seed) {
        GameState state = new GameState();
        state.day = 0;
        state.seed = seed;
        state.randomState = seed == 0 ? 0x9E3779B97F4A7C15L : seed;
        state.nextArmyId = 1;

        String[] countryIds = {"north", "east", "south", "west"};
        String[] countryNames = {"North Union", "East League", "South Republic", "West Federation"};
        String[] colors = {"#5B8FF9", "#F6BD16", "#5AD8A6", "#E8684A"};
        String[] capitals = {"p00", "p03", "p12", "p15"};
        for (int i = 0; i < countryIds.length; i++) {
            Country country = new Country(countryIds[i], countryNames[i], colors[i], capitals[i]);
            state.countries.add(country);
        }
        for (Country country : state.countries) {
            for (Country other : state.countries) {
                country.relations.put(other.id, other == country ? 100 : 0);
            }
        }
        state.countries.get(0).relations.put("east", -20);
        state.countries.get(1).relations.put("north", -20);
        state.countries.get(2).relations.put("west", 15);
        state.countries.get(3).relations.put("south", 15);

        String[] names = {
                "North Gate", "Pinewood", "Iron Valley", "East Port",
                "Stone Ridge", "Red River", "South Field", "Coast",
                "West Mine", "Old Capital", "Green Plains", "Lake District",
                "South Gate", "Desert Edge", "Forest", "Far South"
        };
        String[][] owners = {
                {"north", "north", "east", "east"},
                {"north", "north", "east", "east"},
                {"south", "south", "west", "west"},
                {"south", "south", "west", "west"}
        };
        String[] terrains = {
                "plains", "forest", "mountains", "coast",
                "mountains", "plains", "forest", "coast",
                "mines", "plains", "forest", "lake",
                "plains", "desert", "forest", "mountains"
        };
        for (int y = 0; y < MAP_HEIGHT; y++) {
            for (int x = 0; x < MAP_WIDTH; x++) {
                int index = y * MAP_WIDTH + x;
                Province province = new Province(
                        String.format("p%02d", index), names[index], x, y, owners[y][x], terrains[index],
                        1 + ((index * 7) % 3), (index * 5) % 3, 1 + (index % 2), 0
                );
                state.provinces.add(province);
            }
        }

        for (Country country : state.countries) {
            Province capital = state.province(country.capital);
            Army army = new Army("army_" + state.nextArmyId++, country.id,
                    country.name + " 1st Army", capital.id, null, 60, 0, 100, "infantry");
            state.armies.add(army);
        }
        state.log("A new Frontline campaign has begun.");
        return state;
    }

    public long getDay() {
        return day;
    }

    public long getSeed() {
        return seed;
    }

    public int getNextArmyId() {
        return nextArmyId;
    }

    public String getWinner() {
        return winner;
    }

    public List<Province> getProvinces() {
        return Collections.unmodifiableList(provinces);
    }

    public List<Country> getCountries() {
        return Collections.unmodifiableList(countries);
    }

    public List<Army> getArmies() {
        return Collections.unmodifiableList(armies);
    }

    public List<String> getLog() {
        return Collections.unmodifiableList(log);
    }

    public Province province(String id) {
        if (id == null) return null;
        for (Province province : provinces) {
            if (province.id.equals(id)) return province;
        }
        return null;
    }

    public Country country(String id) {
        if (id == null) return null;
        for (Country country : countries) {
            if (country.id.equals(id)) return country;
        }
        return null;
    }

    public Army army(String id) {
        if (id == null) return null;
        for (Army army : armies) {
            if (army.id.equals(id)) return army;
        }
        return null;
    }

    public Province provinceAt(int x, int y) {
        if (x < 0 || y < 0 || x >= MAP_WIDTH || y >= MAP_HEIGHT) return null;
        return province(String.format("p%02d", y * MAP_WIDTH + x));
    }

    public List<Province> neighbors(Province province) {
        List<Province> result = new ArrayList<>();
        int[][] directions = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
        for (int[] direction : directions) {
            Province neighbor = provinceAt(province.x + direction[0], province.y + direction[1]);
            if (neighbor != null) result.add(neighbor);
        }
        return result;
    }

    public Country countryForController(String controller) {
        if (controller == null) return null;
        for (Country country : countries) {
            if (controller.equals(country.controller)) return country;
        }
        return null;
    }

    public boolean isEliminated(Country country) {
        if (country == null) return true;
        for (Province province : provinces) {
            if (country.id.equals(province.owner)) return false;
        }
        for (Army army : armies) {
            if (country.id.equals(army.owner)) return false;
        }
        return true;
    }

    public void log(String message) {
        log.add("Day " + day + ": " + message);
        if (log.size() > MAX_LOG_ENTRIES) {
            log.remove(0);
        }
    }

    long nextRandom() {
        long x = randomState;
        x ^= x << 13;
        x ^= x >>> 7;
        x ^= x << 17;
        randomState = x;
        return x;
    }

    double randomDouble() {
        return (nextRandom() >>> 11) / (double) (1L << 53);
    }

    int randomInt(int bound) {
        if (bound <= 0) throw new IllegalArgumentException("bound must be positive");
        return (int) Math.floorMod(nextRandom(), bound);
    }

    public static final class Country {
        String id;
        String name;
        String color;
        String capital;
        String controller = "unassigned";
        boolean ai = true;
        int industryPoints = 150;
        int fuel = 80;
        int ammo = 100;
        int supplies = 100;
        int researchPoints = 50;
        int manpower = 100;
        int politicalPower = 20;
        final Set<String> techs = new HashSet<>();
        final Map<String, Integer> relations = new HashMap<>();
        final Set<String> wars = new HashSet<>();

        Country(String id, String name, String color, String capital) {
            this.id = id;
            this.name = name;
            this.color = color;
            this.capital = capital;
        }

        public String getId() { return id; }
        public String getName() { return name; }
        public String getColor() { return color; }
        public String getCapital() { return capital; }
        public String getController() { return controller; }
        public boolean isAi() { return ai; }
        public int getIndustryPoints() { return industryPoints; }
        public int getFuel() { return fuel; }
        public int getAmmo() { return ammo; }
        public int getSupplies() { return supplies; }
        public int getResearchPoints() { return researchPoints; }
        public int getManpower() { return manpower; }
        public int getPoliticalPower() { return politicalPower; }
        public Set<String> getTechs() { return Collections.unmodifiableSet(techs); }
        public Map<String, Integer> getRelations() { return Collections.unmodifiableMap(relations); }
        public Set<String> getWars() { return Collections.unmodifiableSet(wars); }
        public boolean hasTech(String tech) { return techs.contains(tech); }
        public boolean isAtWarWith(String other) { return wars.contains(other); }
        public int relationWith(String other) { return relations.getOrDefault(other, 0); }
    }

    public static final class Province {
        String id;
        String name;
        int x;
        int y;
        String owner;
        String terrain;
        int industry;
        int fuel;
        int infrastructure;
        int fortification;

        Province(String id, String name, int x, int y, String owner, String terrain,
                 int industry, int fuel, int infrastructure, int fortification) {
            this.id = id;
            this.name = name;
            this.x = x;
            this.y = y;
            this.owner = owner;
            this.terrain = terrain;
            this.industry = industry;
            this.fuel = fuel;
            this.infrastructure = infrastructure;
            this.fortification = fortification;
        }

        public String getId() { return id; }
        public String getName() { return name; }
        public int getX() { return x; }
        public int getY() { return y; }
        public String getOwner() { return owner; }
        public String getTerrain() { return terrain; }
        public int getIndustry() { return industry; }
        public int getFuel() { return fuel; }
        public int getInfrastructure() { return infrastructure; }
        public int getFortification() { return fortification; }
    }

    public static final class Army {
        String id;
        String owner;
        String name;
        String province;
        String target;
        int strength;
        int experience;
        int supply;
        String kind;

        Army(String id, String owner, String name, String province, String target,
             int strength, int experience, int supply, String kind) {
            this.id = id;
            this.owner = owner;
            this.name = name;
            this.province = province;
            this.target = target;
            this.strength = strength;
            this.experience = experience;
            this.supply = supply;
            this.kind = kind;
        }

        public String getId() { return id; }
        public String getOwner() { return owner; }
        public String getName() { return name; }
        public String getProvince() { return province; }
        public String getTarget() { return target; }
        public int getStrength() { return strength; }
        public int getExperience() { return experience; }
        public int getSupply() { return supply; }
        public String getKind() { return kind; }
    }
}
