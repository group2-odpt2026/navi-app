package org.opentripplanner.routing.algorithm.raptoradapter.transit.cost;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Set;
import org.opentripplanner.raptor.spi.RaptorCostCalculator;
import org.opentripplanner.raptor.spi.RaptorCostConverter;
import org.opentripplanner.raptor.spi.RaptorTransferConstraint;
import org.opentripplanner.routing.algorithm.raptoradapter.transit.TripSchedule;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * 混雑評価式: S_crowd = (W_rush + W_interval + W_spot) * M_weather
 * M_weather は気象庁リアルタイムJSON（横浜 46106 / 川崎周辺 46091 + 神奈川県東部予報）から自動取得する。
 */
class CrowdingCostCalculator<T extends DefaultTripSchedule> implements RaptorCostCalculator<T> {

  private static final Logger LOG = LoggerFactory.getLogger(CrowdingCostCalculator.class);

  static final double BETA_CROWDING = Double.parseDouble(
    System.getProperty("crowding.beta", "25.0")
  );

  // 10分キャッシュ付き気象庁リアルタイム天気倍率
  private static final long CACHE_TTL_MS = 10 * 60 * 1000L;
  private static volatile double cachedWeatherMultiplier = 1.0;
  private static volatile long lastFetchedMs = 0L;
  private static final ObjectMapper MAPPER = new ObjectMapper();
  private static final HttpClient HTTP = HttpClient.newBuilder()
    .connectTimeout(Duration.ofSeconds(4))
    .build();

  private static final Set<LocalDate> HOLIDAYS = Set.of(
    LocalDate.of(2026, 1, 1),
    LocalDate.of(2026, 1, 12),
    LocalDate.of(2026, 2, 11),
    LocalDate.of(2026, 2, 23),
    LocalDate.of(2026, 3, 20),
    LocalDate.of(2026, 4, 29),
    LocalDate.of(2026, 5, 3),
    LocalDate.of(2026, 5, 4),
    LocalDate.of(2026, 5, 5),
    LocalDate.of(2026, 5, 6),
    LocalDate.of(2026, 7, 20),
    LocalDate.of(2026, 8, 11),
    LocalDate.of(2026, 9, 21),
    LocalDate.of(2026, 9, 22),
    LocalDate.of(2026, 9, 23),
    LocalDate.of(2026, 10, 12),
    LocalDate.of(2026, 11, 3),
    LocalDate.of(2026, 11, 23),
    LocalDate.of(2027, 1, 1),
    LocalDate.of(2027, 1, 11),
    LocalDate.of(2027, 2, 11),
    LocalDate.of(2027, 2, 23),
    LocalDate.of(2027, 3, 21),
    LocalDate.of(2027, 3, 22),
    LocalDate.of(2027, 4, 29),
    LocalDate.of(2027, 5, 3),
    LocalDate.of(2027, 5, 4),
    LocalDate.of(2027, 5, 5),
    LocalDate.of(2027, 7, 19),
    LocalDate.of(2027, 8, 11),
    LocalDate.of(2027, 9, 20),
    LocalDate.of(2027, 9, 23),
    LocalDate.of(2027, 10, 11),
    LocalDate.of(2027, 11, 3),
    LocalDate.of(2027, 11, 23)
  );

  private final RaptorCostCalculator<T> delegate;
  private final CrowdingData data;

  CrowdingCostCalculator(RaptorCostCalculator<T> delegate, CrowdingData data) {
    this.delegate = delegate;
    this.data = data;
  }

  static double resolveWeatherMultiplier() {
    String override = System.getProperty("crowding.weather");
    if (override != null && !override.isBlank()) {
      return Double.parseDouble(override);
    }
    long now = System.currentTimeMillis();
    if (now - lastFetchedMs < CACHE_TTL_MS && lastFetchedMs > 0L) {
      return cachedWeatherMultiplier;
    }
    synchronized (CrowdingCostCalculator.class) {
      if (now - lastFetchedMs < CACHE_TTL_MS && lastFetchedMs > 0L) {
        return cachedWeatherMultiplier;
      }
      cachedWeatherMultiplier = fetchJmaWeatherMultiplier();
      lastFetchedMs = System.currentTimeMillis();
      return cachedWeatherMultiplier;
    }
  }

  private static double fetchJmaWeatherMultiplier() {
    try {
      String latestTime = HTTP.send(
        HttpRequest.newBuilder(
          URI.create("https://www.jma.go.jp/bosai/amedas/data/latest_time.txt")
        )
          .timeout(Duration.ofSeconds(4))
          .build(),
        HttpResponse.BodyHandlers.ofString()
      )
        .body()
        .trim();

      String ts = latestTime.substring(0, 19).replace("-", "").replace("T", "").replace(":", "");
      String amedasJson = HTTP.send(
        HttpRequest.newBuilder(
          URI.create("https://www.jma.go.jp/bosai/amedas/data/map/" + ts + ".json")
        )
          .timeout(Duration.ofSeconds(4))
          .build(),
        HttpResponse.BodyHandlers.ofString()
      ).body();

      JsonNode amedasRoot = MAPPER.readTree(amedasJson);
      // 横浜 (46106) と 日吉/川崎境界 (46091) の最大降水量・風速を取得
      double maxPrecip = 0.0;
      double maxWind = 0.0;
      for (String stationId : new String[] { "46106", "46091" }) {
        JsonNode st = amedasRoot.get(stationId);
        if (st != null) {
          JsonNode p = st.get("precipitation1h");
          if (p != null && p.isArray() && p.size() > 0 && p.get(0).isNumber()) {
            maxPrecip = Math.max(maxPrecip, p.get(0).asDouble());
          }
          JsonNode w = st.get("wind");
          if (w != null && w.isArray() && w.size() > 0 && w.get(0).isNumber()) {
            maxWind = Math.max(maxWind, w.get(0).asDouble());
          }
        }
      }

      // 神奈川県東部（横浜・川崎）の天気予報JSON
      String forecastJson = HTTP.send(
        HttpRequest.newBuilder(
          URI.create("https://www.jma.go.jp/bosai/forecast/data/forecast/140000.json")
        )
          .timeout(Duration.ofSeconds(4))
          .build(),
        HttpResponse.BodyHandlers.ofString()
      ).body();
      JsonNode forecastRoot = MAPPER.readTree(forecastJson);
      String todayWeather = forecastRoot
        .path(0)
        .path("timeSeries")
        .path(0)
        .path("areas")
        .path(0)
        .path("weathers")
        .path(0)
        .asText("");

      double mult;
      if (
        maxPrecip >= 10.0 ||
        maxWind >= 15.0 ||
        todayWeather.contains("大雨") ||
        todayWeather.contains("暴風") ||
        todayWeather.contains("大雪") ||
        todayWeather.contains("雷")
      ) {
        mult = 1.6;
      } else if (maxPrecip > 0.0 || todayWeather.contains("雨") || todayWeather.contains("雪")) {
        mult = 1.3;
      } else {
        mult = 1.0;
      }
      LOG.info(
        "気象庁リアルタイム天気取得成功（横浜・川崎）: 降水量={}mm, 風速={}m/s, 予報='{}' -> M_weather={}",
        maxPrecip,
        maxWind,
        todayWeather,
        mult
      );
      return mult;
    } catch (Exception e) {
      LOG.warn(
        "気象庁リアルタイム天気の取得に失敗したため基準値 1.0 を使用します: {}",
        e.toString()
      );
      return 1.0;
    }
  }

  @Override
  public int boardingCost(
    boolean firstBoarding,
    int prevArrivalTime,
    int boardStopIndex,
    int boardTime,
    T trip,
    RaptorTransferConstraint transferConstraints
  ) {
    return delegate.boardingCost(
      firstBoarding,
      prevArrivalTime,
      boardStopIndex,
      boardTime,
      trip,
      transferConstraints
    );
  }

  @Override
  public int transitCost(int transitDuration, T tripScheduledBoarded) {
    return delegate.transitCost(transitDuration, tripScheduledBoarded);
  }

  @Override
  public int transitArrivalCost(
    int boardCost,
    int alightSlack,
    int transitDuration,
    T trip,
    int toStopIndex
  ) {
    int defaultCost = delegate.transitArrivalCost(
      boardCost,
      alightSlack,
      transitDuration,
      trip,
      toStopIndex
    );
    if (BETA_CROWDING <= 0.0) {
      return defaultCost;
    }
    double seconds = crowdingSeconds(transitDuration, trip, toStopIndex);
    return seconds > 0 ? defaultCost + RaptorCostConverter.toRaptorCost(seconds) : defaultCost;
  }

  double crowdingSeconds(int transitDuration, T trip, int toStopIndex) {
    if (!(trip instanceof TripSchedule schedule)) {
      return 0.0;
    }
    String gtfsTripId = schedule.getOriginalTripTimes().getTrip().getId().getId();
    CrowdingData.TripCrowding tc = data.forTrip(gtfsTripId);
    if (tc == null) {
      return 0.0;
    }

    var pattern = trip.pattern();
    int nStops = pattern.numberOfStopsInPattern();
    int boardTimeSec = -1;

    for (int alight = nStops - 1; alight > 0; alight--) {
      if (pattern.stopIndex(alight) != toStopIndex) {
        continue;
      }
      int bTime = trip.arrival(alight) - transitDuration;
      for (int board = alight - 1; board >= 0; board--) {
        if (trip.departure(board) == bTime) {
          boardTimeSec = bTime;
          break;
        }
      }
      if (boardTimeSec >= 0) {
        break;
      }
    }

    if (boardTimeSec < 0) {
      return 0.0;
    }

    double wRush = computeRushFactor(boardTimeSec);
    double mWeather = resolveWeatherMultiplier();
    double sCrowd = (wRush + tc.wInterval() + tc.wSpot()) * mWeather;

    double rideMin = Math.max(0, transitDuration) / 60.0;
    return BETA_CROWDING * sCrowd * Math.sqrt(rideMin);
  }

  static double computeRushFactor(int boardTimeSec) {
    int hour = Math.floorMod(boardTimeSec / 3600, 24);
    LocalDate date = resolveServiceDate(boardTimeSec);
    DayOfWeek dow = date.getDayOfWeek();
    boolean isWeekendOrHoliday =
      dow == DayOfWeek.SATURDAY || dow == DayOfWeek.SUNDAY || HOLIDAYS.contains(date);

    if (isWeekendOrHoliday) {
      if (hour >= 10 && hour <= 18) {
        return 2.5;
      }
      return 0.5;
    } else {
      if ((hour >= 7 && hour <= 8) || (hour >= 17 && hour <= 19)) {
        return 4.0;
      }
      if (hour >= 9 && hour <= 16) {
        return 1.5;
      }
      return 0.5;
    }
  }

  private static LocalDate resolveServiceDate(int boardTimeSec) {
    String dateProp = System.getProperty("crowding.date");
    LocalDate base =
      dateProp != null && !dateProp.isBlank()
        ? LocalDate.parse(dateProp)
        : LocalDate.now(ZoneId.of("Asia/Tokyo"));
    int dayOffset = Math.floorDiv(boardTimeSec, 86400);
    return base.plusDays(dayOffset);
  }

  @Override
  public int waitCost(int waitTimeInSeconds) {
    return delegate.waitCost(waitTimeInSeconds);
  }

  @Override
  public int calculateRemainingMinCost(
    int minTravelDuration,
    int minNumTransfers,
    int fromStopIndex
  ) {
    return delegate.calculateRemainingMinCost(minTravelDuration, minNumTransfers, fromStopIndex);
  }

  @Override
  public int costEgress(int stopIndex, boolean egressHasRides) {
    return delegate.costEgress(stopIndex, egressHasRides);
  }
}
