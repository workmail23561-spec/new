package dev.totalfront.core;

import dev.totalfront.core.GameState.Army;
import dev.totalfront.core.GameState.Country;
import dev.totalfront.core.GameState.Province;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Game rules. This class deliberately has no Minecraft imports. */
public final class GameEngine {
    public static final int TICKS_PER_DAY = 1200;
    private static final int MAX_RESOURCE = 9999;

    private static final Map<String, Tech> TECHS = new LinkedHashMap<>();
    private static final Map<String, Unit> UNITS = new LinkedHashMap<>();
    static {
        TECHS.put("logistics", new Tech("logistics", "Logistics", 100, "Armies keep supply longer and move more effectively."));
        TECHS.put("armor", new Tech("armor", "Armor Doctrine", 150, "Unlocks stronger armor doctrine and +20% attack."));
        TECHS.put("industry", new Tech("industry", "Industrial Planning", 120, "Adds one industry point to every owned province each day."));
        TECHS.put("diplomacy", new Tech("diplomacy", "Diplomatic Corps", 80, "Improves relations and makes diplomacy cheaper."));
        UNITS.put("infantry", new Unit("infantry", "Infantry", 60, 10, 10, 0, 40));
        UNITS.put("tank", new Unit("tank", "Tank", 100, 20, 20, 10, 70));
        UNITS.put("plane", new Unit("plane", "Plane", 120, 15, 25, 15, 55));
    }

    private final GameState state;

    public GameEngine(GameState state) {
        this.state = state;
    }

    public GameState getState() {
        return state;
    }

    public static Map<String, Tech> techs() {
        return TECHS;
    }

    public static Map<String, Unit> units() {
        return UNITS;
    }

    public ActionResult claimCountry(String countryId, String controller) {
        Country country = state.country(countryId);
        if (country == null) return ActionResult.failure("Unknown country: " + countryId);
        if (!"unassigned".equals(country.controller) && !controller.equals(country.controller)) {
            return ActionResult.failure(country.name + " is already controlled by another player.");
        }
        Country old = state.countryForController(controller);
        if (old != null && old != country) return ActionResult.failure("You already control " + old.name + ".");
        country.controller = controller;
        country.ai = false;
        state.log(country.name + " was claimed by " + controller + ".");
        return ActionResult.success("You now control " + country.name + ".");
    }

    public ActionResult buildIndustry(Country country, String provinceId) {
        if (country == null) return ActionResult.failure("Join a country first with /tf join.");
        Province province = state.province(provinceId);
        if (province == null) return ActionResult.failure("Unknown province: " + provinceId);
        if (!country.id.equals(province.owner)) return ActionResult.failure("You can build only in your own provinces.");
        if (province.industry >= 3) return ActionResult.failure("This province already has maximum industry.");
        if (country.industryPoints < 60) return ActionResult.failure("Building an industry plant costs 60 industry points.");
        country.industryPoints -= 60;
        province.industry++;
        state.log(country.name + " built industry in " + province.name + ".");
        return ActionResult.success("Industry built in " + province.name + " (level " + province.industry + ").");
    }

    public ActionResult fortify(Country country, String provinceId) {
        if (country == null) return ActionResult.failure("Join a country first with /tf join.");
        Province province = state.province(provinceId);
        if (province == null) return ActionResult.failure("Unknown province: " + provinceId);
        if (!country.id.equals(province.owner)) return ActionResult.failure("You can fortify only your own provinces.");
        if (province.fortification >= 3) return ActionResult.failure("This province is already fully fortified.");
        if (country.industryPoints < 30) return ActionResult.failure("Fortification costs 30 industry points.");
        country.industryPoints -= 30;
        province.fortification++;
        state.log(country.name + " fortified " + province.name + ".");
        return ActionResult.success("Fortification increased in " + province.name + ".");
    }

    public ActionResult recruit(Country country, String provinceId) {
        return recruit(country, provinceId, "infantry");
    }

    public ActionResult recruit(Country country, String provinceId, String kind) {
        if (country == null) return ActionResult.failure("Join a country first with /tf join.");
        Unit unit = UNITS.get(kind == null ? "" : kind.toLowerCase(java.util.Locale.ROOT));
        if (unit == null) return ActionResult.failure("Unknown unit. Use infantry, tank or plane.");
        Province province = state.province(provinceId);
        if (province == null) return ActionResult.failure("Unknown province: " + provinceId);
        if (!country.id.equals(province.owner)) return ActionResult.failure("Recruiting must happen in your own province.");
        if (country.industryPoints < unit.industryCost) {
            return ActionResult.failure("Recruiting " + unit.name + " costs " + unit.industryCost + " industry points.");
        }
        if (country.manpower < unit.manpowerCost) {
            return ActionResult.failure("Recruiting " + unit.name + " costs " + unit.manpowerCost + " manpower.");
        }
        if (country.supplies < unit.suppliesCost) {
            return ActionResult.failure("Recruiting " + unit.name + " costs " + unit.suppliesCost + " supplies.");
        }
        if (country.fuel < unit.fuelCost) {
            return ActionResult.failure("Recruiting " + unit.name + " costs " + unit.fuelCost + " fuel.");
        }
        country.industryPoints -= unit.industryCost;
        country.manpower -= unit.manpowerCost;
        country.supplies -= unit.suppliesCost;
        country.fuel -= unit.fuelCost;
        Army army = new Army("army_" + state.nextArmyId++, country.id,
                country.name + " " + unit.name + " " + (state.randomInt(90) + 10), province.id,
                null, unit.strength, 0, 100, unit.id);
        state.armies.add(army);
        state.log(country.name + " recruited " + army.name + " in " + province.name + ".");
        return ActionResult.success("Recruited " + unit.name + " (" + army.id + ") in " + province.name + ".");
    }

    public ActionResult research(Country country, String techId) {
        if (country == null) return ActionResult.failure("Join a country first with /tf join.");
        Tech tech = TECHS.get(techId);
        if (tech == null) return ActionResult.failure("Unknown technology: " + techId);
        if (country.hasTech(techId)) return ActionResult.failure("You already researched " + tech.name + ".");
        if (country.researchPoints < tech.cost) {
            return ActionResult.failure("Research requires " + tech.cost + " research points; you have " + country.researchPoints + ".");
        }
        country.researchPoints -= tech.cost;
        country.techs.add(techId);
        state.log(country.name + " researched " + tech.name + ".");
        return ActionResult.success("Researched " + tech.name + ". " + tech.description);
    }

    public ActionResult orderMove(Country country, String armyId, String targetProvinceId) {
        if (country == null) return ActionResult.failure("Join a country first with /tf join.");
        Army army = state.army(armyId);
        if (army == null || !country.id.equals(army.owner)) return ActionResult.failure("Unknown or foreign army: " + armyId);
        Province from = state.province(army.province);
        Province to = state.province(targetProvinceId);
        if (from == null || to == null) return ActionResult.failure("Unknown province.");
        if (from == to) {
            army.target = null;
            return ActionResult.success(army.name + " cancelled its order.");
        }
        if (!state.neighbors(from).contains(to)) return ActionResult.failure("Armies can order only adjacent provinces.");
        if (!country.id.equals(to.owner) && !country.isAtWarWith(to.owner)) {
            return ActionResult.failure("Declare war before attacking " + state.country(to.owner).name + ".");
        }
        army.target = to.id;
        state.log(army.name + " received an order to move to " + to.name + ".");
        return ActionResult.success(army.name + " will move/attack on the next daily tick.");
    }

    public ActionResult diplomacy(Country country, String otherId, String action) {
        if (country == null) return ActionResult.failure("Join a country first with /tf join.");
        Country other = state.country(otherId);
        if (other == null || other == country) return ActionResult.failure("Choose another country.");
        int discount = country.hasTech("diplomacy") ? 5 : 0;
        switch (action) {
            case "improve" -> {
                int cost = Math.max(5, 10 - discount);
                if (country.politicalPower < cost) return ActionResult.failure("Improving relations costs " + cost + " political power.");
                country.politicalPower -= cost;
                changeRelation(country, other, 15);
                state.log(country.name + " improved relations with " + other.name + ".");
                return ActionResult.success("Relations with " + other.name + " are now " + country.relationWith(other.id) + ".");
            }
            case "declare" -> {
                if (country.isAtWarWith(other.id)) return ActionResult.failure("You are already at war.");
                country.wars.add(other.id);
                other.wars.add(country.id);
                changeRelation(country, other, -40);
                state.log(country.name + " declared war on " + other.name + "!");
                return ActionResult.success("War declared on " + other.name + ".");
            }
            case "peace" -> {
                if (!country.isAtWarWith(other.id)) return ActionResult.failure("You are not at war with this country.");
                int cost = Math.max(10, 20 - discount);
                if (country.politicalPower < cost) return ActionResult.failure("Making peace costs " + cost + " political power.");
                country.politicalPower -= cost;
                country.wars.remove(other.id);
                other.wars.remove(country.id);
                changeRelation(country, other, 10);
                state.log(country.name + " made peace with " + other.name + ".");
                return ActionResult.success("Peace signed with " + other.name + ".");
            }
            default -> {
                return ActionResult.failure("Unknown diplomacy action: " + action);
            }
        }
    }

    /** Advances exactly one day, including production, supply, battles and AI. */
    public void advanceDay() {
        if (state.winner != null) return;
        state.day++;
        produceResources();
        consumeSupplies();
        resolveOrders();
        runAi();
        checkVictory();
    }

    private void produceResources() {
        for (Country country : state.countries) {
            if (state.isEliminated(country)) continue;
            int industry = 0;
            int fuel = 0;
            int supplies = 0;
            int research = 0;
            int manpower = 0;
            for (Province province : state.provinces) {
                if (!country.id.equals(province.owner)) continue;
                industry += 2 + province.industry * 2 + (country.hasTech("industry") ? 1 : 0);
                fuel += province.fuel;
                supplies += 2 + province.infrastructure;
                research += 2 + province.industry;
                manpower += 1 + province.infrastructure / 2;
            }
            country.industryPoints = cap(country.industryPoints + industry);
            country.fuel = cap(country.fuel + fuel);
            country.ammo = cap(country.ammo + 2 + industry / 3);
            country.supplies = cap(country.supplies + supplies);
            country.researchPoints = cap(country.researchPoints + research);
            country.manpower = cap(country.manpower + manpower);
            country.politicalPower = cap(country.politicalPower + 1);
        }
    }

    private void consumeSupplies() {
        for (Army army : new ArrayList<>(state.armies)) {
            Country country = state.country(army.owner);
            if (country == null) continue;
            if (country.supplies > 0) {
                country.supplies--;
                army.supply = 100;
            } else {
                army.supply = Math.max(0, army.supply - (country.hasTech("logistics") ? 12 : 25));
                army.strength = Math.max(0, army.strength - 2);
                if (army.strength == 0) {
                    state.log(army.name + " disbanded because of starvation.");
                    state.armies.remove(army);
                }
            }
        }
    }

    private void resolveOrders() {
        for (Army army : new ArrayList<>(state.armies)) {
            if (state.army(army.id) == null || army.target == null) continue;
            Province from = state.province(army.province);
            Province to = state.province(army.target);
            Country attacker = state.country(army.owner);
            if (from == null || to == null || attacker == null) {
                army.target = null;
                continue;
            }
            if (!state.neighbors(from).contains(to)) {
                army.target = null;
                state.log(army.name + " cancelled an invalid movement order.");
                continue;
            }
            if (from == to) {
                army.target = null;
                continue;
            }
            if (to.owner.equals(attacker.id)) {
                army.province = to.id;
                army.target = null;
                state.log(army.name + " moved to " + to.name + ".");
                continue;
            }
            if (!attacker.isAtWarWith(to.owner)) {
                army.target = null;
                state.log(army.name + " could not attack without a declaration of war.");
                continue;
            }
            resolveBattle(army, from, to, attacker);
        }
    }

    private void resolveBattle(Army army, Province from, Province to, Country attacker) {
        List<Army> defenders = new ArrayList<>();
        for (Army candidate : state.armies) {
            if (candidate != army && to.id.equals(candidate.province)
                    && !attacker.id.equals(candidate.owner)
                    && attacker.isAtWarWith(candidate.owner)) {
                defenders.add(candidate);
            }
        }

        boolean supplied = attacker.fuel > 0 && attacker.ammo >= 2;
        if (attacker.fuel > 0) attacker.fuel--;
        if (attacker.ammo >= 2) attacker.ammo -= 2;
        double attack = army.strength * (0.65 + army.supply / 200.0)
                * (1.0 + army.experience / 400.0)
                * (attacker.hasTech("armor") ? 1.2 : 1.0)
                * (0.85 + state.randomDouble() * 0.3);
        if (!supplied) attack *= 0.65;

        double defense = to.fortification * 10.0 + terrainDefense(to.terrain);
        defense *= 0.9 + state.randomDouble() * 0.2;
        for (Army defender : defenders) {
            defense += defender.strength * (0.65 + defender.supply / 200.0) * 0.8;
        }

        double attackRatio = attack / Math.max(1.0, defense);
        int attackerLoss = clamp((int) Math.round(4 + 10 / Math.max(0.2, attackRatio)), 1, Math.max(1, army.strength));
        int defenderLoss = clamp((int) Math.round(4 + attackRatio * 10), 1, 100);
        army.strength = Math.max(0, army.strength - attackerLoss);
        distributeDefenderLosses(defenders, defenderLoss);
        army.experience = Math.min(100, army.experience + 2);

        boolean defendersGone = defenders.isEmpty() || defenders.stream().allMatch(d -> d.strength <= 0);
        boolean capture = attack > defense * 1.15 && defendersGone;
        if (capture) {
            String previousOwner = to.owner;
            to.owner = attacker.id;
            to.fortification = 0;
            army.province = to.id;
            army.target = null;
            army.strength = Math.max(1, army.strength);
            army.experience = Math.min(100, army.experience + 5);
            state.log(attacker.name + " captured " + to.name + " from " + state.country(previousOwner).name + "!");
        } else {
            army.target = null;
            if (army.strength <= 0) {
                state.log(army.name + " was destroyed in " + to.name + ".");
                state.armies.remove(army);
            } else {
                state.log(attacker.name + " was repelled at " + to.name + ".");
            }
        }
        state.armies.removeIf(a -> a.strength <= 0);
    }

    private void distributeDefenderLosses(List<Army> defenders, int amount) {
        int remaining = amount;
        for (Army defender : defenders) {
            if (remaining <= 0) break;
            int loss = Math.min(defender.strength, Math.max(1, remaining / Math.max(1, defenders.size())));
            defender.strength = Math.max(0, defender.strength - loss);
            remaining -= loss;
        }
        if (remaining > 0 && !defenders.isEmpty()) {
            Army last = defenders.get(defenders.size() - 1);
            last.strength = Math.max(0, last.strength - remaining);
        }
    }

    private void runAi() {
        for (Country country : state.countries) {
            if (!country.ai || state.isEliminated(country)) continue;
            if (country.wars.isEmpty() && state.day > 2 && state.randomInt(100) < 8) {
                Country target = weakestRelation(country);
                if (target != null && country.relationWith(target.id) < -10) {
                    country.wars.add(target.id);
                    target.wars.add(country.id);
                    changeRelation(country, target, -25);
                    state.log(country.name + " declared war on " + target.name + "!");
                }
            }
            if (!country.wars.isEmpty()) {
                for (Army army : state.armies) {
                    if (!country.id.equals(army.owner) || army.target != null) continue;
                    Province from = state.province(army.province);
                    if (from == null) continue;
                    for (Province neighbor : state.neighbors(from)) {
                        if (country.isAtWarWith(neighbor.owner)) {
                            army.target = neighbor.id;
                            break;
                        }
                    }
                    if (army.target != null) break;
                }
            }
            if (country.industryPoints >= 60 && state.randomInt(100) < 35) {
                Province target = bestIndustryProvince(country);
                if (target != null) buildIndustry(country, target.id);
            }
            if (country.industryPoints >= 60 && country.manpower >= 10 && country.supplies >= 10
                    && state.armies.stream().filter(a -> country.id.equals(a.owner)).count() < 3
                    && state.randomInt(100) < 30) {
                Province target = ownedProvince(country);
                if (target != null) recruit(country, target.id);
            }
            for (Tech tech : TECHS.values()) {
                if (!country.hasTech(tech.id) && country.researchPoints >= tech.cost && state.randomInt(100) < 25) {
                    research(country, tech.id);
                    break;
                }
            }
            if (country.politicalPower >= 10 && state.randomInt(100) < 20) {
                Country target = weakestRelation(country);
                if (target != null && !country.isAtWarWith(target.id)) diplomacy(country, target.id, "improve");
            }
        }
    }

    private Country weakestRelation(Country country) {
        Country result = null;
        int lowest = Integer.MAX_VALUE;
        for (Country other : state.countries) {
            if (other == country || state.isEliminated(other) || country.isAtWarWith(other.id)) continue;
            int relation = country.relationWith(other.id);
            if (relation < lowest) {
                lowest = relation;
                result = other;
            }
        }
        return result;
    }

    private Province bestIndustryProvince(Country country) {
        Province result = null;
        for (Province province : state.provinces) {
            if (country.id.equals(province.owner) && province.industry < 3
                    && (result == null || province.industry < result.industry)) result = province;
        }
        return result;
    }

    private Province ownedProvince(Country country) {
        Province capital = state.province(country.capital);
        if (capital != null && country.id.equals(capital.owner)) return capital;
        for (Province province : state.provinces) {
            if (country.id.equals(province.owner)) return province;
        }
        return null;
    }

    private void checkVictory() {
        Country survivor = null;
        int survivors = 0;
        for (Country country : state.countries) {
            if (!state.isEliminated(country)) {
                survivor = country;
                survivors++;
            }
        }
        if (survivors == 1 && survivor != null) {
            state.winner = survivor.id;
            state.log(survivor.name + " controls the continent and wins the campaign!");
        }
    }

    private static void changeRelation(Country a, Country b, int amount) {
        int ab = clamp(a.relationWith(b.id) + amount, -100, 100);
        int ba = clamp(b.relationWith(a.id) + amount, -100, 100);
        a.relations.put(b.id, ab);
        b.relations.put(a.id, ba);
    }

    private static double terrainDefense(String terrain) {
        return switch (terrain) {
            case "mountains" -> 18;
            case "forest" -> 10;
            case "mines", "lake" -> 8;
            case "coast" -> 6;
            case "desert" -> 4;
            default -> 0;
        };
    }

    private static int cap(int value) {
        return Math.min(MAX_RESOURCE, value);
    }

    private static int clamp(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    public record Tech(String id, String name, int cost, String description) {
    }

    public record Unit(String id, String name, int industryCost, int manpowerCost,
                       int suppliesCost, int fuelCost, int strength) {
    }

    public record ActionResult(boolean success, String message) {
        static ActionResult success(String message) {
            return new ActionResult(true, message);
        }

        static ActionResult failure(String message) {
            return new ActionResult(false, message);
        }
    }
}
