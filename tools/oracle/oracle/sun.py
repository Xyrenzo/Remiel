"""Official sunrise/sunset (zenith 90.833°) with the NOAA Solar Calculator equations
(https://gml.noaa.gov/grad/solcalc/calcdetails.html), ТЗ §4.2 / DEF-05.
"""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone

UTC5 = timezone(timedelta(hours=5))
ZENITH = 90.833


def _solar(julian_day: float) -> tuple[float, float]:
    """Returns (declination in degrees, equation of time in minutes)."""
    t = (julian_day - 2451545.0) / 36525.0
    l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360
    m = 357.52911 + t * (35999.05029 - 0.0001537 * t)
    ecc = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
    mr = math.radians(m)
    center = (math.sin(mr) * (1.914602 - t * (0.004817 + 0.000014 * t))
              + math.sin(2 * mr) * (0.019993 - 0.000101 * t)
              + math.sin(3 * mr) * 0.000289)
    omega = math.radians(125.04 - 1934.136 * t)
    apparent = l0 + center - 0.00569 - 0.00478 * math.sin(omega)
    mean_obliq = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60
    obliq = math.radians(mean_obliq + 0.00256 * math.cos(omega))
    declination = math.degrees(math.asin(math.sin(obliq) * math.sin(math.radians(apparent))))
    y = math.tan(obliq / 2) ** 2
    l0r = math.radians(l0)
    eqtime = 4 * math.degrees(
        y * math.sin(2 * l0r) - 2 * ecc * math.sin(mr)
        + 4 * ecc * y * math.sin(mr) * math.cos(2 * l0r)
        - 0.5 * y * y * math.sin(4 * l0r) - 1.25 * ecc * ecc * math.sin(2 * mr))
    return declination, eqtime


def sun_times(day: date, lat: float, lon: float) -> tuple[datetime, datetime] | None:
    """(sunrise, sunset) of the local UTC+5 calendar day; None for polar day/night."""
    midnight_utc = datetime(day.year, day.month, day.day, tzinfo=timezone.utc)
    jd0 = day.toordinal() + 1721424.5  # Julian day at 00:00 UTC
    result = []
    for sign in (-1, 1):  # -1 sunrise, +1 sunset
        minutes = 720 - 4 * lon  # first guess: solar noon, UTC minutes
        for _ in range(3):  # iterate at the event time itself
            declination, eqtime = _solar(jd0 + minutes / 1440)
            cos_ha = (math.cos(math.radians(ZENITH))
                      / (math.cos(math.radians(lat)) * math.cos(math.radians(declination)))
                      - math.tan(math.radians(lat)) * math.tan(math.radians(declination)))
            if not -1 <= cos_ha <= 1:
                return None
            hour_angle = math.degrees(math.acos(cos_ha))
            minutes = 720 - 4 * lon - eqtime + sign * 4 * hour_angle
        result.append((midnight_utc + timedelta(minutes=minutes)).astimezone(UTC5))
    return result[0], result[1]


def is_night(moment: datetime, lat: float, lon: float) -> tuple[bool, datetime, datetime] | None:
    """True if `moment` is strictly between a sunset and the following sunrise."""
    local = moment.astimezone(UTC5)
    times = sun_times(local.date(), lat, lon)
    if times is None:
        return None
    sunrise, sunset = times
    return (local < sunrise or local > sunset), sunrise, sunset
