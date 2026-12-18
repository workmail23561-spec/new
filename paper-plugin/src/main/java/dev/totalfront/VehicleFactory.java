package dev.totalfront;

import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.BlockDisplay;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Transformation;
import org.joml.AxisAngle4f;
import org.joml.Vector3f;

/** Builds simple block-display vehicles without requiring a client resource pack. */
public final class VehicleFactory {
    private final NamespacedKey vehicleKey;

    public VehicleFactory(Plugin plugin) {
        this.vehicleKey = new NamespacedKey(plugin, "vehicle");
    }

    /** Returns the number of display parts, or zero for an unknown vehicle type. */
    public int spawn(Player player, String type) {
        if (type == null) return 0;
        return switch (type.toLowerCase(java.util.Locale.ROOT)) {
            case "tank" -> spawnTank(player);
            case "plane" -> spawnPlane(player);
            default -> 0;
        };
    }

    public int removeNearby(Player player) {
        int removed = 0;
        for (Entity entity : player.getNearbyEntities(32, 32, 32)) {
            String marker = entity.getPersistentDataContainer().get(vehicleKey, PersistentDataType.STRING);
            if (marker != null) {
                entity.remove();
                removed++;
            }
        }
        return removed;
    }

    private int spawnTank(Player player) {
        Location base = player.getLocation().clone().add(0, 0.2, 0);
        String id = "tank";
        int parts = 0;
        parts += part(base, Material.IRON_BLOCK, id, 0, 0.65, 0, 2.4f, 0.7f, 1.4f);
        parts += part(base, Material.DARK_OAK_PLANKS, id, 0, 0.3, -0.85, 2.6f, 0.45f, 0.35f);
        parts += part(base, Material.DARK_OAK_PLANKS, id, 0, 0.3, 0.85, 2.6f, 0.45f, 0.35f);
        parts += part(base, Material.IRON_BLOCK, id, 0, 1.25, 0, 1.2f, 0.55f, 1.0f);
        parts += part(base, Material.IRON_BLOCK, id, 0, 1.35, 1.1, 0.25f, 0.25f, 1.8f);
        parts += part(base, Material.STONE, id, 0, 1.65, 0, 0.45f, 0.25f, 0.45f);
        return parts;
    }

    private int spawnPlane(Player player) {
        Location base = player.getLocation().clone().add(0, 0.2, 0);
        String id = "plane";
        int parts = 0;
        parts += part(base, Material.WHITE_CONCRETE, id, 0, 2.0, 0, 0.65f, 0.55f, 2.8f);
        parts += part(base, Material.LIGHT_BLUE_CONCRETE, id, 0, 2.0, 0, 4.0f, 0.18f, 0.8f);
        parts += part(base, Material.WHITE_CONCRETE, id, 0, 2.0, -1.15, 1.8f, 0.15f, 0.5f);
        parts += part(base, Material.WHITE_CONCRETE, id, 0, 2.55, -1.1, 0.18f, 1.0f, 0.6f);
        parts += part(base, Material.IRON_BLOCK, id, 0, 2.0, 1.55, 0.4f, 0.4f, 0.6f);
        parts += part(base, Material.STONE, id, 0, 2.0, 1.95, 1.8f, 0.12f, 0.12f);
        return parts;
    }

    private int part(Location base, Material material, String id, double x, double y, double z,
                     float scaleX, float scaleY, float scaleZ) {
        Location location = base.clone().add(x, y, z);
        base.getWorld().spawn(location, BlockDisplay.class, display -> {
            display.setBlock(material.createBlockData());
            display.setTransformation(new Transformation(
                    new Vector3f(-scaleX / 2.0f, -scaleY / 2.0f, -scaleZ / 2.0f),
                    new AxisAngle4f(),
                    new Vector3f(scaleX, scaleY, scaleZ),
                    new AxisAngle4f()));
            display.setPersistent(true);
            display.setInvulnerable(true);
            display.setGravity(false);
            display.setCustomName("TotalFront " + id);
            display.getPersistentDataContainer().set(vehicleKey, PersistentDataType.STRING, id);
        });
        return 1;
    }
}
