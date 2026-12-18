package dev.totalfront;

import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.Plugin;

import java.util.List;
import java.util.Optional;

/** Player currency, custom items and the small usable-item interaction. */
public final class ItemShop implements Listener {
    public static final int STARTING_COINS = 100;

    private final NamespacedKey coinsKey;
    private final NamespacedKey itemKey;

    public ItemShop(Plugin plugin) {
        this.coinsKey = new NamespacedKey(plugin, "coins");
        this.itemKey = new NamespacedKey(plugin, "item_id");
    }

    public void ensureCoins(Player player) {
        if (player.getPersistentDataContainer().get(coinsKey, PersistentDataType.INTEGER) == null) {
            player.getPersistentDataContainer().set(coinsKey, PersistentDataType.INTEGER, STARTING_COINS);
        }
    }

    public int coins(Player player) {
        ensureCoins(player);
        Integer value = player.getPersistentDataContainer().get(coinsKey, PersistentDataType.INTEGER);
        return value == null ? STARTING_COINS : value;
    }

    public ShopResult buy(Player player, String itemId) {
        Optional<ShopCatalog.Item> found = ShopCatalog.find(itemId);
        if (found.isEmpty()) {
            return ShopResult.failure("Unknown item. Use /tf shop to see the catalog.");
        }
        ShopCatalog.Item item = found.get();
        int balance = coins(player);
        if (balance < item.price()) {
            return ShopResult.failure("Not enough coins: " + item.displayName() + " costs " + item.price() + ".");
        }
        if (player.getInventory().firstEmpty() == -1) {
            return ShopResult.failure("Your inventory has no free slot.");
        }

        player.getInventory().addItem(createItem(item));
        player.getPersistentDataContainer().set(coinsKey, PersistentDataType.INTEGER, balance - item.price());
        return ShopResult.success("Bought " + item.displayName() + " for " + item.price() + " coins. "
                + "Balance: " + (balance - item.price()) + ".");
    }

    public void sendShop(CommandSender sender) {
        sender.sendMessage("§6=== Total Front shop ===");
        sender.sendMessage("§7Earn coins by playing; new players start with " + STARTING_COINS + ".");
        for (ShopCatalog.Item item : ShopCatalog.items()) {
            sender.sendMessage("§e" + item.id() + " §7— §f" + item.displayName()
                    + " §7(§e" + item.price() + " coins§7)");
        }
        sender.sendMessage("§7Buy with /tf buy <item>");
    }

    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        ensureCoins(event.getPlayer());
    }

    @EventHandler
    public void onInteract(PlayerInteractEvent event) {
        Action action = event.getAction();
        if (action != Action.RIGHT_CLICK_AIR && action != Action.RIGHT_CLICK_BLOCK) return;
        ItemStack stack = event.getItem();
        if (stack == null || !stack.hasItemMeta()) return;
        String itemId = stack.getItemMeta().getPersistentDataContainer()
                .get(itemKey, PersistentDataType.STRING);
        if (!"field_ration".equals(itemId)) return;

        event.setCancelled(true);
        Player player = event.getPlayer();
        if (player.getFoodLevel() >= 20) {
            player.sendMessage("§eYou are already full.");
            return;
        }
        if (stack.getAmount() > 1) {
            stack.setAmount(stack.getAmount() - 1);
        } else if (event.getHand() == EquipmentSlot.OFF_HAND) {
            player.getInventory().setItemInOffHand(null);
        } else {
            player.getInventory().setItemInMainHand(null);
        }
        player.setFoodLevel(Math.min(20, player.getFoodLevel() + 6));
        player.sendMessage("§aField ration consumed. Food restored by 6.");
    }

    private ItemStack createItem(ShopCatalog.Item item) {
        ItemStack stack = new ItemStack(Material.valueOf(item.material()));
        ItemMeta meta = stack.getItemMeta();
        if (meta != null) {
            meta.setDisplayName("§6" + item.displayName());
            meta.setLore(List.of("§7Total Front equipment", "§e" + item.price() + " coins"));
            meta.getPersistentDataContainer().set(itemKey, PersistentDataType.STRING, item.id());
            stack.setItemMeta(meta);
        }
        return stack;
    }
}
