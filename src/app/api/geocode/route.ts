import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-side geocode proxy.
 *
 * Primary source: Nominatim (OpenStreetMap) — answers in ~1s.
 * Fallback: Photon / Komoot — same data, but it has been answering in
 * ~5s lately, which is why the browser's 4s timeout killed every street
 * search and only the local airport/landmark matches ever showed up.
 * Both sources are mapped to the same Photon-like feature shape, so the
 * autocomplete component does not change.
 *
 * Nominatim usage policy: at most 1 req/s, identify the application in
 * User-Agent. This form is low volume (debounced keystrokes), so it fits.
 * Photon docs: https://photon.komoot.io/
 * Nominatim docs: https://nominatim.org/release-docs/develop/api/Search/
 */

type PhotonLikeFeature = {
  type: "Feature";
  properties: Record<string, string | undefined>;
  geometry: { type: "Point"; coordinates: [number, number] };
};

type NominatimResult = {
  osm_type?: string;
  osm_id?: number;
  class?: string;
  type?: string;
  lat?: string;
  lon?: string;
  name?: string;
  address?: Record<string, string | undefined>;
};

function mapNominatim(r: NominatimResult): PhotonLikeFeature | null {
  const lat = parseFloat(r.lat || "");
  const lon = parseFloat(r.lon || "");
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const a = r.address || {};
  const osmType =
    r.osm_type === "node" ? "N" : r.osm_type === "way" ? "W" : r.osm_type === "relation" ? "R" : "";
  return {
    type: "Feature",
    properties: {
      osm_type: osmType,
      osm_id: r.osm_id != null ? String(r.osm_id) : undefined,
      osm_key: r.class,
      osm_value: r.type,
      name: r.name,
      street: a.road,
      housenumber: a.house_number,
      city: a.city || a.town || a.village || a.hamlet,
      town: a.town,
      village: a.village,
      state: a.state,
      postcode: a.postcode,
      country: a.country,
    },
    geometry: { type: "Point", coordinates: [lon, lat] },
  };
}

function rankSfFirst(features: Array<{ properties?: Record<string, string | undefined> }>) {
  const rank = (f: { properties?: Record<string, string | undefined> }) => {
    const p = f.properties || {};
    const city = (p.city || p.town || "").toLowerCase();
    const state = (p.state || "").toLowerCase();
    if (city === "san francisco") return 0;
    if (state === "california" || state === "ca") return 1;
    return 2;
  };
  // Stable sort: Array.prototype.sort is stable, so the source's own
  // text-match order is kept inside each group. (Sorting by raw distance
  // to SF broke exact matches: the "Post Street" street centroid sits
  // closer to downtown than "333 Post Street", and the Fairmont taxi
  // stand sits closer than the hotel itself.)
  features.sort((a, b) => rank(a) - rank(b));
  return features;
}

async function fetchJson(
  url: string,
  timeoutMs: number,
  headers: Record<string, string>
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q") || "";
    if (q.trim().length < 3) {
      return NextResponse.json({ features: [] });
    }

    // 1. Nominatim first (fast, ~1s). Soft-bias to San Francisco with a
    // viewbox; results are re-ranked SF-first below anyway.
    const nomUrl =
      `https://nominatim.openstreetmap.org/search?` +
      `q=${encodeURIComponent(q)}&format=json&addressdetails=1&limit=8&countrycodes=us` +
      `&viewbox=-122.55,37.70,-122.35,37.82&bounded=0`;
    const nomData = await fetchJson(nomUrl, 2500, {
      Accept: "application/json",
      "User-Agent": "AllBlackLimoSF/1.0 (https://www.allblacklimosf.com)",
    });
    const nomResults: NominatimResult[] = Array.isArray(nomData) ? nomData : [];
    const mapped = nomResults
      .map(mapNominatim)
      .filter((f): f is PhotonLikeFeature => f !== null);
    if (mapped.length > 0) {
      return NextResponse.json({ features: rankSfFirst(mapped) });
    }

    // 2. Fallback: Photon (same data, slower). DO NOT append ", USA" to
    // the query: it makes Photon match the token "USA" as text, so
    // "Union Square, USA" returned businesses with USA in the name and
    // pushed Union Square SF out of the top results.
    const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&lat=37.7749&lon=-122.4194`;
    const photonData = await fetchJson(photonUrl, 3000, {
      Accept: "application/json",
      "User-Agent": "AllBlackLimoSF/1.0",
    });
    const features = Array.isArray(
      (photonData as { features?: unknown } | null)?.features
    )
      ? (photonData as { features: Array<{ properties?: Record<string, string | undefined> }> }).features
      : [];
    if (features.length > 0) {
      return NextResponse.json({ ...(photonData as object), features: rankSfFirst(features) });
    }
    return NextResponse.json({ features: [], error: "geocode_failed" });
  } catch (e) {
    console.error("[geocode] failed", e);
    return NextResponse.json({ features: [], error: "geocode_failed" });
  }
}
