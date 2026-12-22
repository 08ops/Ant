"""The weather over the colony. You type your town in Settings; Ant looks it up once on Open-Meteo (free, no key),
keeps its coordinates, and fetches the weather there at most every half hour. Only the town's name, when you save
it, and then its coordinates (to two decimals) ever leave this computer."""
import json
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

GEOCODE = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST = "https://api.open-meteo.com/v1/forecast"
FRESH = 30 * 60          # seconds a reading is good for
RETRY = 10 * 60          # after a failed fetch, wait this long before trying again
KEEP = 6 * 3600          # offline, a reading this old still beats a blank sky
CURRENT = "temperature_2m,is_day,precipitation,rain,showers,snowfall,weather_code,cloud_cover,wind_speed_10m"


class WeatherError(Exception):
    pass


def _get(url, params, timeout=8):
    req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params),
                                 headers={"User-Agent": "Ant-desktop", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        raise WeatherError(f"the weather service answered {err.code}")
    except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, OSError):
        raise WeatherError("couldn't reach the weather service (check your internet connection)")
    except ValueError:
        raise WeatherError("the weather service sent back something odd")


def find_place(text):
    """'Lisbon', or 'Springfield, Illinois' to pick one of several: the best match, or None."""
    name, _, hint = (p.strip() for p in text.partition(","))
    if not name:
        return None
    data = _get(GEOCODE, {"name": name, "count": 10, "language": "en", "format": "json"})
    found = [r for r in (data or {}).get("results") or [] if "latitude" in r and "longitude" in r]
    if hint:
        h = hint.lower()
        found = [r for r in found if any(str(r.get(k) or "").lower().startswith(h)
                                         for k in ("country", "admin1", "admin2", "country_code"))] or found
    if not found:
        return None
    r = found[0]
    region = r.get("admin1") if r.get("admin1") and r.get("admin1") != r.get("name") else ""
    label = ", ".join(x for x in (r["name"], region if hint else "", r.get("country") or "") if x)
    return {"label": label, "lat": round(float(r["latitude"]), 2), "lon": round(float(r["longitude"]), 2)}


def fetch(lat, lon):
    """The weather now, and today's sunrise and sunset as Unix times."""
    d = _get(FORECAST, {"latitude": lat, "longitude": lon, "current": CURRENT, "daily": "sunrise,sunset",
                        "timezone": "auto", "forecast_days": 1})
    cur = (d or {}).get("current")
    if not isinstance(cur, dict) or "weather_code" not in cur:
        raise WeatherError("the weather service sent back something odd")
    zone = timezone(timedelta(seconds=int(d.get("utc_offset_seconds") or 0)))
    sun = None
    try:
        daily = d["daily"]
        sun = [int(datetime.fromisoformat(daily[k][0]).replace(tzinfo=zone).timestamp()) for k in ("sunrise", "sunset")]
    except (KeyError, IndexError, TypeError, ValueError):
        pass        # no sunrise in the polar night or day: the page uses its usual hours

    def num(k):
        try:
            return round(float(cur.get(k) or 0), 1)
        except (TypeError, ValueError):
            return 0.0

    return {"code": int(cur["weather_code"]), "cloud": num("cloud_cover"), "rain": round(num("rain") + num("showers"), 1),
            "snow": num("snowfall"), "precip": num("precipitation"), "wind": num("wind_speed_10m"),
            "temp": num("temperature_2m"), "day": bool(cur.get("is_day")), "sun": sun, "lat": lat, "at": int(time.time())}


_failed_at = 0.0


def current(place, cached, now=None):
    """What to show for a place: the cached reading while it's fresh, else a new one; offline, the last one
    if it isn't too old. Returns (reading or None, whether it is new and should be saved)."""
    global _failed_at
    now = now or time.time()
    same = bool(cached) and cached.get("lat") == place["lat"] and cached.get("place") == place["label"]
    if same and now - cached.get("at", 0) < FRESH:
        return cached, False
    if now - _failed_at >= RETRY:
        try:
            w = fetch(place["lat"], place["lon"])
            w["place"] = place["label"]
            return w, True
        except WeatherError:
            _failed_at = now
    return (cached if same and now - cached.get("at", 0) < KEEP else None), False
