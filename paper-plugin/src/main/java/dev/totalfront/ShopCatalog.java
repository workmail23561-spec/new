package dev.totalfront;

import java.util.List;
import java.util.Optional;

/** Server-independent catalog used by the Paper item shop. */
public final class ShopCatalog {
    private static final List<Item> ITEMS = List.of(
            new Item("iron_sword", "Frontline Iron Sword", 40, "IRON_SWORD"),
            new Item("iron_axe", "Frontline Iron Axe", 35, "IRON_AXE"),
            new Item("leather_chestplate", "Frontline Field Armor", 50, "LEATHER_CHESTPLATE"),
            new Item("bow", "Frontline Hunting Bow", 45, "BOW"),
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
