"use client";

import { useState, useRef, useEffect } from "react";

type Props = {
  id: string;
  placeholder?: string;
  value: string;
  onSelect: (address: string, coords: [number, number] | null) => void;
  variant?: "pickup" | "destination";
};

type Suggestion = {
  label: string;
  lat: number | null;
  lon: number | null;
  category: Category;
  icon: string;
  primary: string;
  secondary: string;
};

import { US_AIRPORTS } from "@/lib/airports";
import { SF_LANDMARKS } from "@/lib/sf-landmarks";

type Category = "airport" | "hotel" | "landmark" | "restaurant" | "transport" | "address" | "place";

/**
 * Bay Area airports with the exact street address (the limo pickup point).
 * The general dataset below only carries city/state; these three are the
 * ones customers use most, so they keep the full address and sort first.
 */
const BAY_AREA_AIRPORTS: Array<{ code: string; name: string; address: string; city: string; lat: number; lon: number }> = [
  { code: "SFO", name: "San Francisco International Airport", address: "780 S Airport Blvd", city: "San Francisco", lat: 37.6213, lon: -122.379 },
  { code: "OAK", name: "Oakland International Airport", address: "1 Airport Dr", city: "Oakland", lat: 37.7126, lon: -122.2197 },
  { code: "SJC", name: "Norman Y. Mineta San José International Airport", address: "1701 Airport Blvd", city: "San José", lat: 37.3639, lon: -121.9289 },
];

const BAY_AREA_CODES = new Set(BAY_AREA_AIRPORTS.map((a) => a.code));

/**
 * Match airports by IATA code or name. Photon (OpenStreetMap) does not index
 * IATA codes, so typing "SFO" returned nothing and customers had to type a
 * street address they don't know. In the US, airports are normally referred
 * to by code, so every US airport that has an IATA code (1,943, see
 * @/lib/airports) is searchable here. Ranking: exact IATA code, IATA prefix,
 * name/city match; California first inside each tier. At most 6 are shown.
 */
function matchAirports(q: string): Suggestion[] {
  const needle = q.trim().toLowerCase();
  if (needle.length < 2) return [];
  const wantsAirport = needle.includes("airport") || needle.includes("aeroporto");

  const toSuggestion = (code: string, name: string, secondary: string, lat: number, lon: number): Suggestion => ({
    label: `${name} (${code}), ${secondary}`,
    lat,
    lon,
    category: "airport" as Category,
    icon: "fa-plane-arrival",
    primary: `${name} (${code})`,
    secondary,
  });

  const out: Suggestion[] = [];
  const seen = new Set<string>();

  // 1. Bay Area airports with the full street address, first.
  for (const a of BAY_AREA_AIRPORTS) {
    const hay = `${a.code} ${a.name} ${a.city}`.toLowerCase();
    if (a.code.toLowerCase().startsWith(needle) || hay.includes(needle) || wantsAirport) {
      out.push(toSuggestion(a.code, a.name, `${a.address}, ${a.city}, CA`, a.lat, a.lon));
      seen.add(a.code);
    }
  }

  // 2. Full US dataset, ranked.
  const exact: typeof US_AIRPORTS = [];
  const prefix: typeof US_AIRPORTS = [];
  const text: typeof US_AIRPORTS = [];
  for (const row of US_AIRPORTS) {
    const [code, name, city, state] = row;
    if (seen.has(code)) continue;
    const codeLower = code.toLowerCase();
    if (codeLower === needle) exact.push(row);
    else if (codeLower.startsWith(needle)) prefix.push(row);
    else if (wantsAirport || `${name} ${city}`.toLowerCase().includes(needle)) text.push(row);
  }
  const rank = (rows: typeof US_AIRPORTS) =>
    rows.sort((a, b) => {
      const caA = a[3] === "CA" ? 0 : 1;
      const caB = b[3] === "CA" ? 0 : 1;
      if (caA !== caB) return caA - caB;
      return a[0].localeCompare(b[0]);
    });
  for (const row of [...rank(exact), ...rank(prefix), ...rank(text)]) {
    if (out.length >= 6) break;
    const [code, name, city, state, lat, lon] = row;
    out.push(toSuggestion(code, name, `${city}, ${state}`, lat, lon));
    seen.add(code);
  }
  return out;
}

/**
 * Match famous San Francisco landmarks by name or alias. Photon ranks by
 * text match, so "Union Square" returned New York and Phoenix first and
 * the San Francisco one didn't even make the top 6 (the ", USA" suffix
 * made it worse). These 46 landmarks are matched locally and shown first,
 * so the SF place always wins. Exact name match first, then alias/name
 * contains. At most 4 are shown.
 */
function matchLandmarks(q: string): Suggestion[] {
  const needle = q.trim().toLowerCase();
  if (needle.length < 2) return [];
  const exact: typeof SF_LANDMARKS = [];
  const contains: typeof SF_LANDMARKS = [];
  for (const row of SF_LANDMARKS) {
    const [name, keywords, , city] = row;
    const hay = `${name} ${keywords} ${city}`.toLowerCase();
    if (name.toLowerCase() === needle || name.toLowerCase().startsWith(needle)) exact.push(row);
    else if (hay.includes(needle)) contains.push(row);
  }
  const out: Suggestion[] = [];
  for (const row of [...exact, ...contains]) {
    if (out.length >= 4) break;
    const [name, , address, city, lat, lon] = row;
    out.push({
      label: address ? `${name}, ${address}, ${city}, CA` : `${name}, ${city}, CA`,
      lat,
      lon,
      category: "landmark" as Category,
      icon: "fa-landmark",
      primary: name,
      secondary: address ? `${address}, ${city}, CA` : `${city}, CA`,
    });
  }
  return out;
}

function categorize(props: Record<string, string | undefined>): { category: Category; icon: string } {
  const osmId = props.osm_id || "";
  const osmValue = props.osm_value || "";
  const osmKey = props.osm_key || "";
  const name = (props.name || "").toLowerCase();

  // Airport detection
  if (
    osmKey === "aeroway" ||
    osmValue === "aerodrome" ||
    osmValue === "airport" ||
    name.includes("airport") ||
    name.includes("intl") ||
    /\b(sfo|oak|sjc|lax|jfk|lga)\b/i.test(name)
  ) {
    return { category: "airport", icon: "fa-plane-arrival" };
  }
  // Hotel
  if (osmValue === "hotel" || osmKey === "tourism" && (osmValue === "hotel" || osmValue === "motel" || osmValue === "guest_house") || name.includes("hotel") || name.includes("resort")) {
    return { category: "hotel", icon: "fa-hotel" };
  }
  // Restaurant
  if (osmKey === "amenity" && (osmValue === "restaurant" || osmValue === "cafe" || osmValue === "bar") || name.includes("restaurant")) {
    return { category: "restaurant", icon: "fa-utensils" };
  }
  // Landmark
  if (osmKey === "tourism" || osmValue === "attraction" || osmValue === "museum" || osmValue === "viewpoint" || name.includes("tower") || name.includes("bridge") || name.includes("square") || name.includes("park") || name.includes("stadium")) {
    return { category: "landmark", icon: "fa-landmark" };
  }
  // Transport hub (train station, bus)
  if (osmKey === "railway" || osmValue === "station" || osmValue === "bus_station" || name.includes("station") || name.includes("terminal")) {
    return { category: "transport", icon: "fa-train" };
  }
  // Default
  return { category: "place", icon: "fa-location-dot" };
}

function buildLabel(props: Record<string, string | undefined>): { primary: string; secondary: string } {
  const name = props.name || "";
  const street = props.street || "";
  const housenumber = props.housenumber || "";
  const city = props.city || props.town || props.village || props.hamlet || "";
  const state = props.state || "";
  const postcode = props.postcode || "";

  const streetAddress = `${housenumber} ${street}`.trim();
  // House-number results have no `name` — without the housenumber here the
  // exact address "333 Post Street" was shown as just "Post Street".
  const primary = name || streetAddress || city || "Location";

  // When the place name IS the street ("Market Street"), repeating it in
  // the secondary line showed "Market Street, Market Street, ..." — skip
  // the street there when it duplicates the name.
  const streetDuplicated = !!name && !!streetAddress && name.toLowerCase() === streetAddress.toLowerCase();
  let secondary = "";
  if (name && streetAddress && !streetDuplicated) {
    secondary = [streetAddress, city, state, postcode].filter(Boolean).join(", ");
  } else if (name) {
    secondary = [city, state, postcode].filter(Boolean).join(", ");
  } else {
    secondary = [city, state, postcode].filter(Boolean).join(", ");
  }
  if (!secondary) secondary = props.country || "";

  return { primary, secondary };
}

export function AddressAutocomplete({ id, placeholder, value, onSelect, variant = "pickup" }: Props) {
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(value);
  }, [value]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, []);

  function search(q: string) {
    if (q.trim().length < 3) {
      setItems([]);
      setOpen(false);
      return;
    }
    setLoading(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      // Airports (SFO, OAK, SJC...) are matched locally and always come first —
      // Photon does not index IATA codes, so "SFO" alone returned nothing.
      // SF landmarks (Union Square, Fisherman's Wharf...) are matched locally
      // too, right after the airports — Photon ranks New York first for
      // names that exist in several cities.
      const airportMatches = matchAirports(q);
      const landmarkMatches = matchLandmarks(q);
      try {
        // 8s: the server proxy may take up to ~5.5s when it falls back
        // from Nominatim to Photon. The old 4s timeout killed every
        // street search (Photon answers in ~5s), so only the local
        // airport/landmark matches ever showed up.
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000) });
        const data = await res.json();
        const features: Array<{ properties?: Record<string, string | undefined>; geometry?: { coordinates?: [number, number] } }> =
          Array.isArray(data?.features) ? data.features : [];
        const list: Suggestion[] = features.map((f) => {
          const props = f.properties || {};
          const geo = f.geometry || {};
          const { category, icon } = categorize(props);
          const { primary, secondary } = buildLabel(props);
          const label = [primary, secondary].filter(Boolean).join(", ");
          const coords: [number, number] | null =
            Array.isArray(geo.coordinates) && geo.coordinates.length === 2
              ? [geo.coordinates[1], geo.coordinates[0]]
              : null;
          return { label, lat: coords ? coords[0] : null, lon: coords ? coords[1] : null, category, icon, primary, secondary };
        });
        // Dedupe: skip a Photon result when it is the same airport or
        // landmark we already show.
        const localNames = new Set([
          ...airportMatches.map((a) => a.primary.toLowerCase()),
          ...landmarkMatches.map((a) => a.primary.toLowerCase()),
        ]);
        const merged = [
          ...airportMatches,
          ...landmarkMatches,
          ...list.filter((s) => !localNames.has(s.primary.toLowerCase())),
        ];
        // Dedupe identical labels: one street can come back as several
        // OSM segments with the same displayed text (Market Street showed
        // the same line 3x for ZIP 94143 and 2x for 94114).
        const seenLabels = new Set<string>();
        const deduped = merged.filter((s) => {
          const key = s.label.toLowerCase();
          if (seenLabels.has(key)) return false;
          seenLabels.add(key);
          return true;
        });
        setItems(deduped);
        setOpen(deduped.length > 0);
        setActive(-1);
      } catch {
        // Photon failed: still show the local airport and landmark matches.
        const local = [...airportMatches, ...landmarkMatches];
        setItems(local);
        setOpen(local.length > 0);
      } finally {
        setLoading(false);
      }
    }, 280);
  }

  function choose(s: Suggestion) {
    setText(s.label);
    setOpen(false);
    setActive(-1);
    const coords: [number, number] | null =
      s.lat != null && s.lon != null ? [s.lat, s.lon] : null;
    onSelect(s.label, coords);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || items.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      choose(items[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const variantIcon = variant === "pickup" ? "fa-circle-dot" : "fa-flag-checkered";
  const variantColor = variant === "pickup" ? "var(--gold-bright)" : "var(--muted)";

  return (
    <div className="address-autocomplete-wrapper" ref={boxRef}>
      <div className="address-autocomplete__icon" aria-hidden="true">
        <i className={`fa-solid ${variantIcon}`} style={{ color: variantColor }} />
      </div>
      <input
        id={id}
        type="text"
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          search(e.target.value);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => { if (items.length > 0) setOpen(true); }}
      />
      {loading && (
        <div className="address-autocomplete__spinner" aria-hidden="true">
          <i className="fa-solid fa-spinner fa-spin" />
        </div>
      )}
      {(open || loading) && (
        <div className="address-suggestions" style={{ display: open || loading ? "block" : "none" }}>
          {loading && items.length === 0 && (
            <div className="address-suggestion-item address-suggestion-item--loading">
              <i className="fa-solid fa-spinner fa-spin" />
              <span>Searching locations…</span>
            </div>
          )}
          {!loading &&
            items.map((s, i) => (
              <div
                key={i}
                className={`address-suggestion-item${i === active ? " is-active" : ""}`}
                onClick={() => choose(s)}
                onMouseEnter={() => setActive(i)}
              >
                <span className="address-suggestion-item__icon">
                  <i className={`fa-solid ${s.icon}`} />
                </span>
                <span className="address-suggestion-item__body">
                  <strong className="address-suggestion-item__primary">{s.primary}</strong>
                  <small className="address-suggestion-item__secondary">{s.secondary}</small>
                </span>
                <span className="address-suggestion-item__category">{s.category}</span>
              </div>
            ))}
          {!loading && items.length === 0 && text.trim().length >= 3 && (
            <div className="address-suggestion-item address-suggestion-item--empty">
              <i className="fa-solid fa-magnifying-glass" />
              <span>No matches. Try a different search.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
