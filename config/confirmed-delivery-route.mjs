// Booking actions send only the street address to the internal resolver.
export async function resolveConfirmedDeliveryRoute(url, key, address) {
  if (!address) return null;
  try {
    const response = await fetch(`${url}/functions/v1/vacleaner-address-v1`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ action: "confirmed_house_route", address }),
      signal: AbortSignal.timeout(14500),
    });
    if (!response.ok) return null;
    return (await response.json())?.route ?? null;
  } catch {
    return null;
  }
}
