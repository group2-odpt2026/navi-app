package org.opentripplanner.routing.algorithm.raptoradapter.transit.cost;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import javax.annotation.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * 混雑度計算に使う CSV（crowding_trips.csv）を読み込むクラス。
 */
public final class CrowdingData {

  private static final Logger LOG = LoggerFactory.getLogger(CrowdingData.class);
  private static volatile CrowdingData instance;
  private static volatile boolean initialized = false;

  public record TripCrowding(double wInterval, double wSpot) {}

  private final Map<String, TripCrowding> byTripId;

  private CrowdingData(Map<String, TripCrowding> byTripId) {
    this.byTripId = byTripId;
  }

  @Nullable
  public static CrowdingData instance() {
    if (!initialized) {
      synchronized (CrowdingData.class) {
        if (!initialized) {
          String dir = System.getProperty("crowding.dir");
          if (dir == null || dir.isBlank()) {
            dir = System.getProperty("sickness.dir");
          }
          instance = load(dir);
          initialized = true;
        }
      }
    }
    return instance;
  }

  @Nullable
  public TripCrowding forTrip(String gtfsTripId) {
    return byTripId.get(gtfsTripId);
  }

  @Nullable
  private static CrowdingData load(@Nullable String dir) {
    if (dir == null || dir.isBlank()) {
      return null;
    }
    Path tripsCsv = Path.of(dir, "crowding_trips.csv");
    if (!Files.exists(tripsCsv)) {
      LOG.info("crowding_trips.csv が見つからないため、混雑コストは無効です ({})", dir);
      return null;
    }
    try {
      Map<String, TripCrowding> map = new HashMap<>();
      try (BufferedReader r = Files.newBufferedReader(tripsCsv, StandardCharsets.UTF_8)) {
        String[] header = r.readLine().replace("\uFEFF", "").split(",");
        int iTrip = col(header, "trip_id");
        int iInt = col(header, "w_interval");
        int iSpot = col(header, "w_spot");
        String line;
        while ((line = r.readLine()) != null) {
          if (line.isBlank()) {
            continue;
          }
          String[] f = line.split(",");
          map.put(
            f[iTrip].trim(),
            new TripCrowding(
              Double.parseDouble(f[iInt].trim()),
              Double.parseDouble(f[iSpot].trim())
            )
          );
        }
      }
      LOG.info("混雑データを読み込みました: 便 {} 件 ({})", map.size(), dir);
      return new CrowdingData(map);
    } catch (IOException | RuntimeException e) {
      LOG.error("混雑データの読み込みに失敗しました ({}): {}", dir, e.toString());
      return null;
    }
  }

  private static int col(String[] header, String name) {
    for (int i = 0; i < header.length; i++) {
      if (header[i].trim().equals(name)) {
        return i;
      }
    }
    throw new IllegalArgumentException("列が見つかりません: " + name);
  }
}
