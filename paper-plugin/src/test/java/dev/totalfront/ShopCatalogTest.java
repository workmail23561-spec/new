package dev.totalfront;

import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ShopCatalogTest {
    @Test
    void catalogHasUniqueItemsAndPositivePrices() {
        Set<String> ids = new HashSet<>();
        for (ShopCatalog.Item item : ShopCatalog.items()) {
            assertTrue(ids.add(item.id()), "Duplicate item id: " + item.id());
            assertTrue(item.price() > 0, "Price must be positive");
            assertTrue(item.material().startsWith("IRON_") || item.material().equals("LEATHER_CHESTPLATE")
                    || item.material().equals("BOW") || item.material().equals("BREAD"));
        }
        assertEquals(5, ids.size());
    }

    @Test
    void lookupIsCaseInsensitiveAndRejectsUnknownItems() {
        assertEquals("field_ration", ShopCatalog.find("FIELD_RATION").orElseThrow().id());
        assertTrue(ShopCatalog.find("not_an_item").isEmpty());
        assertTrue(ShopCatalog.find(null).isEmpty());
    }
}
