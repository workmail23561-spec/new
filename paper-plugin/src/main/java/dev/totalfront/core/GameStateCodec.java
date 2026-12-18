package dev.totalfront.core;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;

/** Versioned binary codec for the world save file. */
public final class GameStateCodec {
    private static final int MAGIC = 0x54463031; // TF01
    private static final int VERSION = 1;
    private static final int MAX_COLLECTION_SIZE = 10_000;

    private GameStateCodec() {
    }

    public static void write(GameState state, OutputStream output) throws IOException {
        DataOutputStream out = new DataOutputStream(output);
        out.writeInt(MAGIC);
        out.writeInt(VERSION);
        out.writeLong(state.day);
        out.writeLong(state.seed);
        out.writeLong(state.randomState);
        out.writeInt(state.nextArmyId);
        writeNullableString(out, state.winner);

        out.writeInt(state.countries.size());
        for (GameState.Country country : state.countries) writeCountry(out, country);
        out.writeInt(state.provinces.size());
        for (GameState.Province province : state.provinces) writeProvince(out, province);
        out.writeInt(state.armies.size());
        for (GameState.Army army : state.armies) writeArmy(out, army);
        out.writeInt(state.log.size());
        for (String entry : state.log) out.writeUTF(entry);
        out.flush();
    }

    public static GameState read(InputStream input) throws IOException {
        DataInputStream in = new DataInputStream(input);
        if (in.readInt() != MAGIC) throw new IOException("Not a Frontline save file");
        int version = in.readInt();
        if (version != VERSION) throw new IOException("Unsupported Frontline save version: " + version);
        GameState state = new GameState();
        state.day = in.readLong();
        state.seed = in.readLong();
        state.randomState = in.readLong();
        state.nextArmyId = in.readInt();
        state.winner = readNullableString(in);

        int countryCount = readCount(in);
        for (int i = 0; i < countryCount; i++) state.countries.add(readCountry(in));
        int provinceCount = readCount(in);
        for (int i = 0; i < provinceCount; i++) state.provinces.add(readProvince(in));
        int armyCount = readCount(in);
        for (int i = 0; i < armyCount; i++) state.armies.add(readArmy(in));
        int logCount = readCount(in);
        for (int i = 0; i < logCount; i++) state.log.add(in.readUTF());
        return state;
    }

    private static void writeCountry(DataOutputStream out, GameState.Country country) throws IOException {
        out.writeUTF(country.id);
        out.writeUTF(country.name);
        out.writeUTF(country.color);
        out.writeUTF(country.capital);
        out.writeUTF(country.controller);
        out.writeBoolean(country.ai);
        out.writeInt(country.industryPoints);
        out.writeInt(country.fuel);
        out.writeInt(country.ammo);
        out.writeInt(country.supplies);
        out.writeInt(country.researchPoints);
        out.writeInt(country.manpower);
        out.writeInt(country.politicalPower);
        writeStringSet(out, country.techs);
        out.writeInt(country.relations.size());
        for (Map.Entry<String, Integer> entry : country.relations.entrySet()) {
            out.writeUTF(entry.getKey());
            out.writeInt(entry.getValue());
        }
        writeStringSet(out, country.wars);
    }

    private static GameState.Country readCountry(DataInputStream in) throws IOException {
        GameState.Country country = new GameState.Country(in.readUTF(), in.readUTF(), in.readUTF(), in.readUTF());
        country.controller = in.readUTF();
        country.ai = in.readBoolean();
        country.industryPoints = in.readInt();
        country.fuel = in.readInt();
        country.ammo = in.readInt();
        country.supplies = in.readInt();
        country.researchPoints = in.readInt();
        country.manpower = in.readInt();
        country.politicalPower = in.readInt();
        readStringSet(in, country.techs);
        int relationCount = readCount(in);
        for (int i = 0; i < relationCount; i++) country.relations.put(in.readUTF(), in.readInt());
        readStringSet(in, country.wars);
        return country;
    }

    private static void writeProvince(DataOutputStream out, GameState.Province province) throws IOException {
        out.writeUTF(province.id);
        out.writeUTF(province.name);
        out.writeInt(province.x);
        out.writeInt(province.y);
        out.writeUTF(province.owner);
        out.writeUTF(province.terrain);
        out.writeInt(province.industry);
        out.writeInt(province.fuel);
        out.writeInt(province.infrastructure);
        out.writeInt(province.fortification);
    }

    private static GameState.Province readProvince(DataInputStream in) throws IOException {
        return new GameState.Province(in.readUTF(), in.readUTF(), in.readInt(), in.readInt(), in.readUTF(),
                in.readUTF(), in.readInt(), in.readInt(), in.readInt(), in.readInt());
    }

    private static void writeArmy(DataOutputStream out, GameState.Army army) throws IOException {
        out.writeUTF(army.id);
        out.writeUTF(army.owner);
        out.writeUTF(army.name);
        out.writeUTF(army.province);
        writeNullableString(out, army.target);
        out.writeInt(army.strength);
        out.writeInt(army.experience);
        out.writeInt(army.supply);
        out.writeUTF(army.kind);
    }

    private static GameState.Army readArmy(DataInputStream in) throws IOException {
        return new GameState.Army(in.readUTF(), in.readUTF(), in.readUTF(), in.readUTF(), readNullableString(in),
                in.readInt(), in.readInt(), in.readInt(), in.readUTF());
    }

    private static void writeStringSet(DataOutputStream out, java.util.Set<String> values) throws IOException {
        out.writeInt(values.size());
        for (String value : values) out.writeUTF(value);
    }

    private static void readStringSet(DataInputStream in, java.util.Set<String> target) throws IOException {
        int size = readCount(in);
        for (int i = 0; i < size; i++) target.add(in.readUTF());
    }

    private static void writeNullableString(DataOutputStream out, String value) throws IOException {
        out.writeBoolean(value != null);
        if (value != null) out.writeUTF(value);
    }

    private static String readNullableString(DataInputStream in) throws IOException {
        return in.readBoolean() ? in.readUTF() : null;
    }

    private static int readCount(DataInputStream in) throws IOException {
        int count = in.readInt();
        if (count < 0 || count > MAX_COLLECTION_SIZE) throw new IOException("Invalid collection size: " + count);
        return count;
    }
}
