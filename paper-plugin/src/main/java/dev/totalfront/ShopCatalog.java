package dev.totalfront;

import java.util.List;
import java.util.Optional;

/** Server-independent catalog used by the Paper item shop. */
public final class ShopCatalog {
    private static final List<Item> ITEMS = List.of(
            new Item("iron_sword", "Frontline Iron Sword", 40, "IRON_SWORD"),
            new Item("diamond_sword", "Frontline Diamond Sword", 90, "DIAMOND_SWORD"),
            new Item("iron_axe", "Frontline Iron Axe", 35, "IRON_AXE"),
            new Item("bow", "Frontline Hunting Bow", 45, "BOW"),
            new Item("crossbow", "Frontline Crossbow", 70, "CROSSBOW"),
            new Item("shield", "Frontline Shield", 30, "SHIELD"),
            new Item("leather_chestplate", "Frontline Field Armor", 50, "LEATHER_CHESTPLATE"),
            new Item("iron_chestplate", "Frontline Iron Armor", 75, "IRON_CHESTPLATE"),
            new Item("diamond_chestplate", "Frontline Diamond Armor", 120, "DIAMOND_CHESTPLATE"),
            new Item("iron_helmet", "Frontline Iron Helmet", 35, "IRON_HELMET"),
            new Item("diamond_helmet", "Frontline Diamond Helmet", 80, "DIAMOND_HELMET"),
            new Item("field_ration", "Field Ration", 15, "BREAD")
    );

    private ShopCatalog() {
    }

    public static List<Item> items() {
        return ITEMS;
    }

    public static Optional<Item> find(String id) {
        if (id == null) return Optional.empty();
        return ITEMS.stream().filter(item -> item.id().equalsIgnoreCase(id)).findFirst();
    }

    public record Item(String id, String displayName, int price, String material) {
    }
}
