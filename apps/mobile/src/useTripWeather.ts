// Keeps the weather of the planned route current: reads the saved forecast at once, refreshes it when
// the phone is online, and ages it while the app stays open.
import { useCallback, useEffect, useRef, useState } from "react";
import type { WeatherTripPlan, WeatherTripResult } from "@remiel/weather";
import { forecastNeedsRefresh, readTripWeather, refreshTripWeather, weatherPlan } from "./domain/weather.ts";
import type { MobileServices } from "./services.ts";
import type { TripInput } from "./domain/trip.ts";

export interface TripWeather {
  routeKey: string;
  result: WeatherTripResult | null;
  /** The route is being prepared or a forecast is on its way. */
  loading: boolean;
  /** The last online refresh failed; the saved forecast or climatology is shown. */
  failed: boolean;
  refresh(): void;
}

const storage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
};

/** `route` is the trip without its weather; null while the plan is incomplete or the road data loads. */
export function useTripWeather(services: MobileServices, route: TripInput | null): TripWeather {
  const day = route?.days[0];
  const vehicle = route?.vehicle as { drive?: unknown } | undefined;
  const routeKey = day ? (day.nodes as string[]).join("-") : "";
  const requestKey = day ? `${routeKey}|${String(day.start_at)}|${String(vehicle?.drive ?? "")}` : "";
  const latest = useRef(route);
  latest.current = route;
  const [state, setState] = useState<{ key: string; result: WeatherTripResult | null; failed: boolean }>(
    { key: "", result: null, failed: false });
  const [loading, setLoading] = useState(false);
  const planRef = useRef<{ key: string; routeKey: string; plan: WeatherTripPlan } | null>(null);
  const sequence = useRef(0);

  const online = useCallback(async (key: string, forced: boolean) => {
    const current = planRef.current;
    if (!current || current.key !== key) return;
    const plan = { ...current.plan, nowMs: Date.now() };
    const saved = readTripWeather(storage, current.routeKey, plan);
    if (!navigator.onLine || (!forced && !forecastNeedsRefresh(saved))) {
      setState({ key, result: saved, failed: forced && !navigator.onLine });
      return;
    }
    const ticket = ++sequence.current;
    setState({ key, result: saved, failed: false });
    setLoading(true);
    try {
      const result = await refreshTripWeather(storage, current.routeKey, plan,
        (url, init) => window.fetch(url, init));
      if (ticket === sequence.current) setState({ key, result, failed: false });
    } catch {
      if (ticket === sequence.current) setState({ key, result: saved, failed: true });
    } finally {
      if (ticket === sequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    sequence.current += 1;
    if (!requestKey) {
      planRef.current = null;
      setLoading(false);
      setState({ key: "", result: null, failed: false });
      return;
    }
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      const trip = latest.current;
      if (!trip) return;
      void services.preview(trip).then(preview => {
        if (!active) return;
        const plan = preview && weatherPlan(preview, Date.now());
        if (!plan) {
          planRef.current = null;
          setState({ key: requestKey, result: null, failed: false });
          setLoading(false);
          return;
        }
        planRef.current = { key: requestKey, routeKey, plan };
        setLoading(false);
        void online(requestKey, false);
      }, () => {
        if (!active) return;
        planRef.current = null;
        setState({ key: requestKey, result: null, failed: false });
        setLoading(false);
      });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [services, requestKey, routeKey, online]);

  useEffect(() => {
    const reconnect = () => void online(requestKey, false);
    const age = () => {
      const current = planRef.current;
      if (!current || current.key !== requestKey || document.visibilityState !== "visible") return;
      const result = readTripWeather(storage, current.routeKey, { ...current.plan, nowMs: Date.now() });
      setState(previous => previous.key === requestKey ? { ...previous, result } : previous);
    };
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", age);
    const timer = window.setInterval(age, 5 * 60_000);
    return () => {
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", age);
      window.clearInterval(timer);
    };
  }, [requestKey, online]);

  const current = state.key === requestKey && requestKey !== "";
  return {
    routeKey,
    result: current ? state.result : null,
    loading,
    failed: current && state.failed,
    refresh: () => void online(requestKey, true),
  };
}
