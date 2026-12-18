package dev.totalfront.core;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

/** Stores one campaign in the minecraft world directory. */
public final class GameStorage {
    public static final String FILE_NAME = "totalfront_state.bin";

    private GameStorage() {
    }

    public static GameState load(Path worldDirectory) throws IOException {
        Path file = worldDirectory.resolve(FILE_NAME);
        if (!Files.isRegularFile(file)) return null;
        try (InputStream input = new BufferedInputStream(Files.newInputStream(file))) {
            return GameStateCodec.read(input);
        }
    }

    public static void save(Path worldDirectory, GameState state) throws IOException {
        Files.createDirectories(worldDirectory);
        Path file = worldDirectory.resolve(FILE_NAME);
        Path temporary = worldDirectory.resolve(FILE_NAME + ".tmp");
        try (OutputStream output = new BufferedOutputStream(Files.newOutputStream(temporary))) {
            GameStateCodec.write(state, output);
        }
        try {
            Files.move(temporary, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException ignored) {
            Files.move(temporary, file, StandardCopyOption.REPLACE_EXISTING);
        }
    }
}
